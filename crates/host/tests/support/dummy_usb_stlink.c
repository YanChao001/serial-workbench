// Independent ST-Link V2.1 and STM32F40x peer for the Linux dummy USB controller.
#define _DEFAULT_SOURCE
#include <endian.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/usb/raw_gadget.h>
#include <pthread.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <unistd.h>

enum { COMMAND_BYTES = 16, TRANSFER_BYTES = 6144, FLASH_BYTES = 1024 * 1024 };
enum { BULK_OUT = 0x01, BULK_IN = 0x81, BULK_PACKET_BYTES = 64 };
enum { STLINK_MODE_MASS = 0x01, STLINK_MODE_DEBUG = 0x02, STLINK_OK = 0x80 };

static const uint32_t flash_base = 0x08000000;
static const uint32_t chip_id = 0x10016413;
static const uint32_t silicon_uid[] = {0x00112233, 0x44556677, 0x8899aabb};
static const uint32_t flash_options = 0x0fffaa00;

#define FLASH_KEYR 0x40023c04U
#define FLASH_SR 0x40023c0cU
#define FLASH_CR 0x40023c10U
#define FLASH_OPTCR 0x40023c14U
#define FLASH_LOCK (1U << 31)
#define FLASH_START (1U << 16)
#define FLASH_SECTOR_MASK (0x1fU << 3)
#define FLASH_SECTOR_ERASE (1U << 1)
#define FLASH_PROGRAM (1U << 0)
#define FLASH_PROGRAM_HALFWORD (1U << 8)
#define FLASH_KEY1 0x45670123U
#define FLASH_KEY2 0xcdef89abU
#define CPU_DHCSR 0xe000edf0U
#define CPU_DCRDR 0xe000edf8U
#define CPU_DEMCR 0xe000edfcU

static const unsigned char device[] = {
    18, USB_DT_DEVICE, 0x00, 0x02, 0, 0, 0, BULK_PACKET_BYTES,
    0x83, 0x04, 0x4b, 0x37, 0, 0x01, 1, 2, 3, 1,
};
static const unsigned char configuration[] = {
    9, USB_DT_CONFIG, 32, 0, 1, 1, 0, 0x80, 25,
    9, USB_DT_INTERFACE, 0, 0, 2, USB_CLASS_VENDOR_SPEC, 0, 0, 0,
    7, USB_DT_ENDPOINT, BULK_OUT, USB_ENDPOINT_XFER_BULK, BULK_PACKET_BYTES, 0, 0,
    7, USB_DT_ENDPOINT, BULK_IN, USB_ENDPOINT_XFER_BULK, BULK_PACKET_BYTES, 0, 0,
};
static const char *const strings[] = {
    NULL, "Serial Workbench tests", "ST-Link V2.1 fixture", "SWBSTLINK01",
};

struct peer {
    int usb;
    int in_endpt, out_endpt;
    bool configured, worker_started;
    unsigned char *flash;
    uint32_t flash_control, dcrdr, demcr;
    bool first_key, halted, debug_enabled;
    unsigned char mode;
    bool flash_written, corrupt_read, pause_next_write, suppress_status;
};

struct endpoint_packet {
    uint16_t endpoint, flags;
    uint32_t length;
    unsigned char data[TRANSFER_BYTES];
};
struct control_event {
    uint32_t type, length;
    struct usb_ctrlrequest setup;
};
_Static_assert(offsetof(struct endpoint_packet, data) == offsetof(struct usb_raw_ep_io, data), "endpoint ABI");
_Static_assert(offsetof(struct control_event, setup) == offsetof(struct usb_raw_event, data), "event ABI");
_Static_assert(sizeof(configuration) == 32, "USB configuration length");

static void fail(const char *message)
{
    perror(message);
    exit(1);
}

static void protocol_error(const char *message, uint32_t value)
{
    fprintf(stderr, "ST-Link fixture: %s (0x%08x)\n", message, value);
    exit(1);
}

static uint16_t load_u16(const unsigned char *data)
{
    return (uint16_t)(data[0] | ((uint16_t)data[1] << 8));
}

static uint32_t load_u32(const unsigned char *data)
{
    return (uint32_t)load_u16(data) | ((uint32_t)load_u16(data + 2) << 16);
}

static void store_u32(unsigned char *data, uint32_t value)
{
    for (unsigned int index = 0; index < 4; ++index)
        data[index] = (unsigned char)(value >> (8 * index));
}

static void record(const char *operation, unsigned int offset, unsigned int length)
{
    printf("%s %u %u\n", operation, offset, length);
    fflush(stdout);
}

static int send_ep0(struct peer *peer, const void *data, unsigned int size, unsigned int requested)
{
    struct endpoint_packet packet = { .length = size < requested ? size : requested };
    memcpy(packet.data, data, packet.length);
    return ioctl(peer->usb, USB_RAW_IOCTL_EP0_WRITE, &packet);
}

static int acknowledge(struct peer *peer)
{
    struct endpoint_packet packet = {0};
    return ioctl(peer->usb, USB_RAW_IOCTL_EP0_READ, &packet);
}

static int stall(struct peer *peer)
{
    return ioctl(peer->usb, USB_RAW_IOCTL_EP0_STALL, 0);
}

static int descriptor(struct peer *peer, unsigned int type, unsigned int id, unsigned int length)
{
    if (type == USB_DT_DEVICE && id == 0)
        return send_ep0(peer, device, sizeof(device), length);
    if (type == USB_DT_CONFIG && id == 0)
        return send_ep0(peer, configuration, sizeof(configuration), length);
    if (type != USB_DT_STRING || id >= sizeof(strings) / sizeof(strings[0]))
        return stall(peer);
    if (id == 0) {
        const unsigned char languages[] = {4, USB_DT_STRING, 0x09, 0x04};
        return send_ep0(peer, languages, sizeof(languages), length);
    }
    unsigned char text[126] = {0, USB_DT_STRING};
    size_t count = strlen(strings[id]);
    text[0] = (unsigned char)(2 + 2 * count);
    for (size_t index = 0; index < count; ++index)
        text[2 + 2 * index] = (unsigned char)strings[id][index];
    return send_ep0(peer, text, text[0], length);
}

static void *serve_bulk(void *context);

static int enable_endpoint(struct peer *peer, uint8_t address)
{
    struct usb_endpoint_descriptor endpoint = {
        .bLength = USB_DT_ENDPOINT_SIZE,
        .bDescriptorType = USB_DT_ENDPOINT,
        .bEndpointAddress = address,
        .bmAttributes = USB_ENDPOINT_XFER_BULK,
        .wMaxPacketSize = htole16(BULK_PACKET_BYTES),
    };
    return ioctl(peer->usb, USB_RAW_IOCTL_EP_ENABLE, &endpoint);
}

static int standard(struct peer *peer, const struct usb_ctrlrequest *setup, unsigned int value, unsigned int length)
{
    const unsigned char status[2] = {0};
    const unsigned char configuration_value = peer->configured;
    switch (setup->bRequest) {
    case USB_REQ_GET_DESCRIPTOR:
        return descriptor(peer, value >> 8, value & 0xff, length);
    case USB_REQ_GET_STATUS:
        return send_ep0(peer, status, sizeof(status), length);
    case USB_REQ_GET_CONFIGURATION:
        return send_ep0(peer, &configuration_value, 1, length);
    case USB_REQ_GET_INTERFACE:
        return send_ep0(peer, status, 1, length);
    case USB_REQ_SET_CONFIGURATION:
        if (value > 1 || length != 0)
            return stall(peer);
        if (value == 1) {
            if (!peer->worker_started) {
                peer->out_endpt = enable_endpoint(peer, BULK_OUT);
                peer->in_endpt = enable_endpoint(peer, BULK_IN);
                if (peer->out_endpt < 0 || peer->in_endpt < 0)
                    fail("enable dummy ST-Link endpoints");
            }
            if (ioctl(peer->usb, USB_RAW_IOCTL_CONFIGURE, 0) < 0)
                fail("configure dummy ST-Link");
            if (!peer->worker_started) {
                pthread_t worker;
                int error = pthread_create(&worker, NULL, serve_bulk, peer);
                if (error != 0) {
                    errno = error;
                    fail("start dummy ST-Link bulk worker");
                }
                pthread_detach(worker);
                peer->worker_started = true;
            }
        }
        peer->configured = value != 0;
        return acknowledge(peer);
    case USB_REQ_SET_INTERFACE:
        return value == 0 && length == 0 ? acknowledge(peer) : stall(peer);
    default:
        return stall(peer);
    }
}

static void erase_sector(struct peer *peer, unsigned int sector)
{
    if (sector >= 12)
        protocol_error("invalid Flash sector", sector);
    unsigned int base;
    unsigned int size;
    if (sector < 4) {
        size = 16 * 1024;
        base = size * sector;
    } else if (sector == 4) {
        size = 64 * 1024;
        base = 64 * 1024;
    } else {
        size = 128 * 1024;
        base = size * (sector - 4);
    }
    memset(peer->flash + base, 0xff, size);
    record("erase", base, size);
}

static uint32_t register_value(const struct peer *peer, uint32_t address)
{
    switch (address) {
    case 0xe0042000U: return chip_id;
    case 0x1fff7a10U: return silicon_uid[0];
    case 0x1fff7a14U: return silicon_uid[1];
    case 0x1fff7a18U: return silicon_uid[2];
    case FLASH_OPTCR: return flash_options;
    case FLASH_SR: return 0;
    case FLASH_CR: return peer->flash_control;
    case 0xe000ed00U: return 0x410fc241;
    case 0xe000ef40U: return 0x10110021;
    case 0xe000ef44U: return 0x11000011;
    case CPU_DHCSR:
        return (1U << 16) | (peer->halted ? ((1U << 17) | 2U) : 0U) | peer->debug_enabled;
    case CPU_DCRDR: return peer->dcrdr;
    case CPU_DEMCR: return peer->demcr;
    case 0xe000ed30U: // DFSR
    case 0xe0001000U: // DWT_CTRL
    case 0xe0002000U: // FP_CTRL
        return 0;
    default:
        protocol_error("unexpected target register read", address);
    }
    return 0;
}

static void set_register(struct peer *peer, uint32_t address, uint32_t value)
{
    switch (address) {
    case FLASH_KEYR:
        if (!(peer->flash_control & FLASH_LOCK))
            protocol_error("unlock attempted while Flash already unlocked", value);
        if (value == FLASH_KEY1 && !peer->first_key) {
            peer->first_key = true;
        } else if (value == FLASH_KEY2 && peer->first_key) {
            peer->flash_control &= ~FLASH_LOCK;
            peer->first_key = false;
        } else {
            protocol_error("invalid Flash unlock sequence", value);
        }
        break;
    case FLASH_CR:
        if (value == FLASH_LOCK) {
            peer->flash_control = value;
            break;
        }
        if (!peer->halted || (peer->flash_control & FLASH_LOCK))
            protocol_error("Flash command requires halted and unlocked target", value);
        if ((value & ~FLASH_SECTOR_MASK) == (FLASH_SECTOR_ERASE | FLASH_START)) {
            erase_sector(peer, (value & FLASH_SECTOR_MASK) >> 3);
            peer->flash_control = value & ~FLASH_START;
        } else if (value == FLASH_PROGRAM || value == (FLASH_PROGRAM | FLASH_PROGRAM_HALFWORD)) {
            peer->flash_control = value;
        } else {
            protocol_error("unexpected Flash control command", value);
        }
        break;
    case CPU_DHCSR:
        if (value >> 16 != 0xa05f)
            protocol_error("invalid debug key", value);
        peer->debug_enabled = (value & 1) != 0;
        peer->halted = (value & 2) != 0;
        break;
    case CPU_DCRDR:
        peer->dcrdr = value;
        break;
    case CPU_DEMCR:
        peer->demcr = value;
        break;
    default:
        protocol_error("unexpected target register write", address);
    }
}

static bool flash_range(uint32_t address, unsigned int length, unsigned int *offset)
{
    if (address < flash_base || address - flash_base >= FLASH_BYTES)
        return false;
    *offset = address - flash_base;
    if (length > FLASH_BYTES - *offset)
        protocol_error("Flash transfer exceeds memory", address);
    return true;
}

static void read_memory(struct peer *peer, uint32_t address, unsigned char *data, unsigned int length)
{
    unsigned int offset;
    if (flash_range(address, length, &offset)) {
        memcpy(data, peer->flash + offset, length);
        if (peer->corrupt_read && peer->flash_written && (peer->flash_control & FLASH_LOCK)) {
            data[0] ^= 1;
            peer->corrupt_read = false;
        }
        record("read", offset, length);
        return;
    }
    if (address == 0x1fff7a22U && length == 2) {
        const unsigned int capacity_kib = FLASH_BYTES / 1024;
        data[0] = (unsigned char)capacity_kib;
        data[1] = (unsigned char)(capacity_kib >> 8);
        return;
    }
    if (length % 4 != 0)
        protocol_error("unexpected target register read length", length);
    for (unsigned int index = 0; index < length; index += 4)
        store_u32(data + index, register_value(peer, address + index));
}

static void write_memory(struct peer *peer, uint32_t address,
    const unsigned char *data, unsigned int length, unsigned int width)
{
    unsigned int offset;
    if (flash_range(address, length, &offset)) {
        bool allowed_width = (width == 1 && peer->flash_control == FLASH_PROGRAM)
            || (width == 2 && peer->flash_control == (FLASH_PROGRAM | FLASH_PROGRAM_HALFWORD));
        if (!peer->halted || !allowed_width || length != width)
            protocol_error("unexpected Flash programming transfer", address);
        for (unsigned int index = 0; index < length; ++index) {
            if ((peer->flash[offset + index] & data[index]) != data[index])
                protocol_error("Flash write attempted to set an unerased bit", address + index);
            peer->flash[offset + index] &= data[index];
        }
        peer->flash_written = true;
        record("write", offset, length);
        if (peer->pause_next_write) {
            peer->pause_next_write = false;
            peer->suppress_status = true;
        }
        return;
    }
    if (width != 4 || length != 4)
        protocol_error("unexpected target register write length", length);
    set_register(peer, address, load_u32(data));
}

static bool bulk_transfer(struct peer *peer, unsigned long request, struct endpoint_packet *packet)
{
    int result = ioctl(peer->usb, request, packet);
    if (result < 0) {
        if (errno == EINTR || errno == ESHUTDOWN || errno == ECONNRESET)
            return false;
        fail("dummy ST-Link bulk transfer");
    }
    if ((unsigned int)result != packet->length)
        protocol_error("short bulk transfer", (uint32_t)result);
    return true;
}

static bool receive_bulk(struct peer *peer, unsigned char *data, unsigned int length)
{
    struct endpoint_packet packet = { .endpoint = (uint16_t)peer->out_endpt, .length = length };
    if (!bulk_transfer(peer, USB_RAW_IOCTL_EP_READ, &packet))
        return false;
    memcpy(data, packet.data, length);
    return true;
}

static void send_bulk(struct peer *peer, const unsigned char *data, unsigned int length)
{
    struct endpoint_packet packet = { .endpoint = (uint16_t)peer->in_endpt, .length = length };
    memcpy(packet.data, data, length);
    bulk_transfer(peer, USB_RAW_IOCTL_EP_WRITE, &packet);
}

static void transfer_memory(struct peer *peer, const unsigned char *command,
    unsigned int width, bool reading)
{
    uint32_t address = load_u32(command + 2);
    unsigned int length = load_u16(command + 6);
    unsigned int limit = width == 1 ? BULK_PACKET_BYTES : TRANSFER_BYTES;
    if (!length || length > limit || length % width || address % width
        || load_u32(command + 8) != 0)
        protocol_error("invalid ST-Link memory transfer", address);
    unsigned char data[TRANSFER_BYTES];
    if (reading) {
        read_memory(peer, address, data, length);
        // ST-Link V2 returns two USB bytes for a one-byte memory request.
        if (length == 1) {
            data[1] = 0;
            send_bulk(peer, data, 2);
        } else {
            send_bulk(peer, data, length);
        }
    } else if (receive_bulk(peer, data, length)) {
        write_memory(peer, address, data, length, width);
    }
}

enum stlink_debug_command {
    READ_MEM32 = 0x07,
    WRITE_MEM32 = 0x08,
    READ_MEM8 = 0x0c,
    WRITE_MEM8 = 0x0d,
    LEAVE_DEBUG = 0x21,
    ENTER_DEBUG = 0x30,
    READ_IDCODES = 0x31,
    READ_CORE_REGISTER = 0x33,
    WRITE_DEBUG_REGISTER = 0x35,
    READ_DEBUG_REGISTER = 0x36,
    DRIVE_RESET = 0x3c,
    LAST_MEMORY_STATUS = 0x3e,
    SET_SWD_FREQUENCY = 0x43,
    READ_MEM16 = 0x47,
    WRITE_MEM16 = 0x48,
};

static uint32_t core_register(unsigned int selector)
{
    switch (selector) {
    case 13: // SP
    case 17: // MSP
        return 0x20001000;
    case 15: // PC
        return flash_base;
    case 16: // xPSR
        return 1U << 24;
    default:
        if (selector > 0x5f)
            protocol_error("unexpected CPU register selector", selector);
        return 0;
    }
}

static void debug_command(struct peer *peer, const unsigned char *command)
{
    unsigned char result[12] = {STLINK_OK};
    if (peer->mode != STLINK_MODE_DEBUG && command[1] != ENTER_DEBUG && command[1] != SET_SWD_FREQUENCY)
        protocol_error("debug command outside SWD mode", command[1]);
    switch (command[1]) {
    case ENTER_DEBUG:
        if (command[2] != 0xa3)
            protocol_error("unexpected debug transport", command[2]);
        peer->mode = STLINK_MODE_DEBUG;
        send_bulk(peer, result, 2);
        break;
    case LEAVE_DEBUG:
        peer->mode = STLINK_MODE_MASS;
        break;
    case SET_SWD_FREQUENCY:
        send_bulk(peer, result, 2);
        break;
    case READ_IDCODES:
        store_u32(result + 4, 0x2ba01477);
        send_bulk(peer, result, 12);
        break;
    case READ_CORE_REGISTER:
        store_u32(result + 4, core_register(command[2]));
        send_bulk(peer, result, 8);
        break;
    case WRITE_DEBUG_REGISTER:
        set_register(peer, load_u32(command + 2), load_u32(command + 6));
        send_bulk(peer, result, 2);
        break;
    case READ_DEBUG_REGISTER:
        store_u32(result + 4, register_value(peer, load_u32(command + 2)));
        send_bulk(peer, result, 8);
        break;
    case DRIVE_RESET:
        // HLA deasserts nRST on attachment, including with reset_config none.
        if (command[2] != 1)
            protocol_error("unexpected reset assertion or pulse", command[2]);
        send_bulk(peer, result, 2);
        break;
    case LAST_MEMORY_STATUS:
        if (peer->suppress_status) {
            peer->suppress_status = false;
            // 此事务已提交半字；等测试取消等待中的 Host，再由新连接发下一条命令。
            puts("pause");
            fflush(stdout);
        } else {
            send_bulk(peer, result, 12);
        }
        break;
    case READ_MEM32:
    case WRITE_MEM32:
        transfer_memory(peer, command, 4, command[1] == READ_MEM32);
        break;
    case READ_MEM16:
    case WRITE_MEM16:
        transfer_memory(peer, command, 2, command[1] == READ_MEM16);
        break;
    case READ_MEM8:
    case WRITE_MEM8:
        transfer_memory(peer, command, 1, command[1] == READ_MEM8);
        break;
    default:
        protocol_error("unexpected ST-Link debug command", command[1]);
    }
}

static void *serve_bulk(void *context)
{
    struct peer *peer = context;
    for (;;) {
        unsigned char command[COMMAND_BYTES];
        if (!receive_bulk(peer, command, sizeof(command))) {
            usleep(1000);
            continue;
        }
        switch (command[0]) {
        case 0xf1: { // V2J26M21, with 16-bit memory operations enabled.
            unsigned int version = (2U << 12) | (26U << 6) | 21U;
            const unsigned char reply[] = {
                (unsigned char)(version >> 8), (unsigned char)version, 0x83, 0x04, 0x4b, 0x37,
            };
            send_bulk(peer, reply, sizeof(reply));
            break;
        }
        case 0xf2:
            debug_command(peer, command);
            break;
        case 0xf5: {
            const unsigned char reply[] = {peer->mode, 0};
            send_bulk(peer, reply, sizeof(reply));
            break;
        }
        case 0xf7: {
            unsigned char reply[8]; // 2 * 1375 * 1.2 / 1000 = 3.3 V.
            store_u32(reply, 1000);
            store_u32(reply + 4, 1375);
            send_bulk(peer, reply, sizeof(reply));
            break;
        }
        default:
            protocol_error("unexpected ST-Link command", command[0]);
        }
    }
    return NULL;
}

int main(int argc, char **argv)
{
    if (argc != 4 || (strcmp(argv[3], "write") && strcmp(argv[3], "corrupt") && strcmp(argv[3], "cancel"))) {
        fprintf(stderr, "Usage: %s <dummy UDC> <flash file> <write|corrupt|cancel>\n", argv[0]);
        return 2;
    }
    int flash_file = open(argv[2], O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
    if (flash_file < 0 || ftruncate(flash_file, FLASH_BYTES) < 0)
        fail("create dummy ST-Link flash");
    unsigned char *flash = mmap(NULL, FLASH_BYTES, PROT_READ | PROT_WRITE, MAP_SHARED, flash_file, 0);
    if (flash == MAP_FAILED)
        fail("map dummy ST-Link flash");
    close(flash_file);
    memset(flash, 0x5a, FLASH_BYTES);

    struct peer peer = {
        .usb = open("/dev/raw-gadget", O_RDWR | O_CLOEXEC),
        .flash = flash,
        .flash_control = FLASH_LOCK,
        .debug_enabled = true,
        .mode = STLINK_MODE_MASS,
        .corrupt_read = strcmp(argv[3], "corrupt") == 0,
        .pause_next_write = strcmp(argv[3], "cancel") == 0,
    };
    if (peer.usb < 0)
        fail("open Linux raw gadget");
    struct usb_raw_init init = { .driver_name = "dummy_udc", .speed = USB_SPEED_FULL };
    if (strlen(argv[1]) >= sizeof(init.device_name))
        return 2;
    memcpy(init.device_name, argv[1], strlen(argv[1]) + 1);
    if (ioctl(peer.usb, USB_RAW_IOCTL_INIT, &init) < 0 || ioctl(peer.usb, USB_RAW_IOCTL_RUN, 0) < 0)
        fail("start Linux raw gadget");

    for (;;) {
        struct control_event event = { .length = sizeof(event.setup) };
        if (ioctl(peer.usb, USB_RAW_IOCTL_EVENT_FETCH, &event) < 0) {
            if (errno == EINTR)
                continue;
            fail("receive USB control event");
        }
        if (event.type != USB_RAW_EVENT_CONTROL)
            continue;
        unsigned int value = le16toh(event.setup.wValue);
        unsigned int length = le16toh(event.setup.wLength);
        int result = ((event.setup.bRequestType & USB_TYPE_MASK) == USB_TYPE_STANDARD)
            ? standard(&peer, &event.setup, value, length)
            : stall(&peer);
        if (result < 0 && errno != EINTR && errno != ESHUTDOWN && errno != ECONNRESET) {
            fprintf(stderr, "USB control request %02x/%02x (%u, %u) failed\n",
                event.setup.bRequestType, event.setup.bRequest, value, length);
            fail("answer USB control request");
        }
    }
}
