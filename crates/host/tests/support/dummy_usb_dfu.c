// Independent STM32 DfuSe peer for the Linux dummy USB controller.
#define _DEFAULT_SOURCE
#include <endian.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/usb/raw_gadget.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <unistd.h>

enum { FLASH_BYTES = 1024 * 1024, TRANSFER_BYTES = 1024 };
static const uint32_t flash_base = 0x08000000;
static const unsigned char device[] = {
    18, USB_DT_DEVICE, 0x00, 0x02, 0, 0, 0, 64,
    0x83, 0x04, 0x11, 0xdf, 0, 0x22, 1, 2, 3, 1,
};
static const unsigned char configuration[] = {
    9, USB_DT_CONFIG, 27, 0, 1, 1, 0, 0x80, 25,
    9, USB_DT_INTERFACE, 0, 0, 0, USB_CLASS_APP_SPEC, 1, 2, 4,
    9, 0x21, 0x07, 0xff, 0, TRANSFER_BYTES & 0xff, TRANSFER_BYTES >> 8, 0x1a, 0x01,
};
static const char *const strings[] = {
    NULL, "Serial Workbench tests", "STM32 DFU fixture", "SWBDFUTEST001",
    "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg",
};

enum request { DOWNLOAD = 1, UPLOAD, GET_STATUS, CLEAR_STATUS, GET_STATE, ABORT };
enum dfu_state {
    DFU_IDLE = 2, DOWNLOAD_SYNC, DOWNLOAD_BUSY, DOWNLOAD_IDLE,
    UPLOAD_IDLE = 9,
};

struct peer {
    int usb;
    unsigned char *flash;
    uint32_t address;
    enum dfu_state state;
    int configured;
    unsigned int corrupt_read;
    unsigned int pause_next_write;
    unsigned int poll_ms;
};

struct ep0_packet {
    uint16_t endpoint, flags;
    uint32_t length;
    unsigned char data[TRANSFER_BYTES];
};
struct control_event {
    uint32_t type, length;
    struct usb_ctrlrequest setup;
};
_Static_assert(offsetof(struct ep0_packet, data) == offsetof(struct usb_raw_ep_io, data), "EP0 ABI");
_Static_assert(offsetof(struct control_event, setup) == offsetof(struct usb_raw_event, data), "event ABI");

static void fail(const char *operation)
{
    perror(operation);
    exit(1);
}

static int send_ep0(struct peer *peer, const void *data, unsigned int size, unsigned int requested)
{
    struct ep0_packet packet = { .length = size < requested ? size : requested };
    memcpy(packet.data, data, packet.length);
    return ioctl(peer->usb, USB_RAW_IOCTL_EP0_WRITE, &packet);
}

static int acknowledge(struct peer *peer)
{
    struct ep0_packet packet = {0};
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
    text[0] = 2 + 2 * count;
    for (size_t i = 0; i < count; i++)
        text[2 + 2 * i] = strings[id][i];
    return send_ep0(peer, text, text[0], length);
}

static int standard(struct peer *peer, const struct usb_ctrlrequest *setup, unsigned int value, unsigned int length)
{
    const unsigned char status[2] = {0};
    unsigned char current = peer->configured;
    switch (setup->bRequest) {
    case USB_REQ_GET_DESCRIPTOR:
        return descriptor(peer, value >> 8, value & 0xff, length);
    case USB_REQ_GET_STATUS:
        return send_ep0(peer, status, sizeof(status), length);
    case USB_REQ_GET_CONFIGURATION:
        return send_ep0(peer, &current, 1, length);
    case USB_REQ_GET_INTERFACE:
        return send_ep0(peer, status, 1, length);
    case USB_REQ_SET_CONFIGURATION:
        if (value > 1 || length != 0)
            return stall(peer);
        if (value == 1 && ioctl(peer->usb, USB_RAW_IOCTL_CONFIGURE, 0) < 0)
            fail("configure dummy DFU device");
        peer->configured = value;
        peer->state = DFU_IDLE;
        return acknowledge(peer);
    case USB_REQ_SET_INTERFACE:
        return value == 0 && length == 0 ? acknowledge(peer) : stall(peer);
    default:
        return stall(peer);
    }
}

static void erase_sector(unsigned char *flash, unsigned int offset)
{
    const unsigned int first_large_sector = 128 * 1024;
    unsigned int size = offset < 64 * 1024 ? 16 * 1024
        : offset < first_large_sector ? 64 * 1024 : 128 * 1024;
    unsigned int base = offset - offset % size;
    memset(flash + base, 0xff, size);
    printf("erase %u %u\n", base, size);
}

static int download(struct peer *peer, unsigned int block, unsigned int length)
{
    if ((block == 0 && length != 5) || block == 1 || length == 0 || length > TRANSFER_BYTES)
        return stall(peer);
    struct ep0_packet packet = { .length = length };
    int received = ioctl(peer->usb, USB_RAW_IOCTL_EP0_READ, &packet);
    if (received < 0 || (unsigned int)received != length)
        return received;
    unsigned char *data = packet.data;
    peer->poll_ms = 1;
    if (block == 0) {
        uint32_t address = (uint32_t)data[1] | (uint32_t)data[2] << 8
            | (uint32_t)data[3] << 16 | (uint32_t)data[4] << 24;
        if (address < flash_base || address - flash_base >= FLASH_BYTES) {
            fprintf(stderr, "DFU command outside flash at 0x%08x\n", address);
            exit(1);
        }
        if (data[0] == 0x41)
            erase_sector(peer->flash, address - flash_base);
        else if (data[0] == 0x21)
            peer->address = address - flash_base;
        else {
            fprintf(stderr, "Unexpected DFU command 0x%02x\n", data[0]);
            exit(1);
        }
    } else {
        unsigned int offset = peer->address + (block - 2) * TRANSFER_BYTES;
        if (offset >= FLASH_BYTES || length > FLASH_BYTES - offset) {
            fprintf(stderr, "DFU write outside flash at %u\n", offset);
            exit(1);
        }
        for (unsigned int i = 0; i < length; i++)
            peer->flash[offset + i] &= data[i];
        printf("write %u %u\n", offset, length);
        if (peer->pause_next_write) {
            peer->poll_ms = 5000;
            peer->pause_next_write = 0;
        }
    }
    fflush(stdout);
    peer->state = DOWNLOAD_SYNC;
    return received;
}

static int dfu_request(struct peer *peer, const struct usb_ctrlrequest *setup, unsigned int value, unsigned int length)
{
    unsigned char state = peer->state;
    if (le16toh(setup->wIndex) != 0)
        return stall(peer);
    switch (setup->bRequest) {
    case GET_STATUS: {
        unsigned int wait = 0;
        if (peer->state == DOWNLOAD_SYNC) {
            state = DOWNLOAD_BUSY;
            peer->state = DOWNLOAD_IDLE;
            wait = peer->poll_ms;
        }
        unsigned char result[] = {0, wait & 0xff, (wait >> 8) & 0xff, 0, state, 0};
        return send_ep0(peer, result, sizeof(result), length);
    }
    case GET_STATE:
        return send_ep0(peer, &state, 1, length);
    case DOWNLOAD:
        return download(peer, value, length);
    case UPLOAD: {
        if (value < 2 || length > TRANSFER_BYTES)
            return stall(peer);
        unsigned int offset = peer->address + (value - 2) * TRANSFER_BYTES;
        if (offset >= FLASH_BYTES || length > FLASH_BYTES - offset)
            return stall(peer);
        unsigned char readback[TRANSFER_BYTES];
        memcpy(readback, peer->flash + offset, length);
        if (peer->corrupt_read && offset == 0 && length > 0)
            readback[0] ^= 1;
        printf("read %u %u\n", offset, length);
        fflush(stdout);
        peer->state = UPLOAD_IDLE;
        return send_ep0(peer, readback, length, length);
    }
    case ABORT:
    case CLEAR_STATUS:
        peer->state = DFU_IDLE;
        return acknowledge(peer);
    default:
        return stall(peer);
    }
}

int main(int argc, char **argv)
{
    if (argc != 4 || (strcmp(argv[3], "write") && strcmp(argv[3], "corrupt") && strcmp(argv[3], "cancel"))) {
        fprintf(stderr, "Usage: %s <dummy UDC> <flash file> <write|corrupt|cancel>\n", argv[0]);
        return 2;
    }
    int flash_file = open(argv[2], O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
    if (flash_file < 0 || ftruncate(flash_file, FLASH_BYTES) < 0)
        fail("create dummy DFU flash");
    unsigned char *flash = mmap(NULL, FLASH_BYTES, PROT_READ | PROT_WRITE, MAP_SHARED, flash_file, 0);
    if (flash == MAP_FAILED)
        fail("map dummy DFU flash");
    close(flash_file);
    memset(flash, 0x5a, FLASH_BYTES);
    struct peer peer = {
        .usb = open("/dev/raw-gadget", O_RDWR | O_CLOEXEC),
        .flash = flash,
        .state = DFU_IDLE,
        .corrupt_read = strcmp(argv[3], "corrupt") == 0,
        .pause_next_write = strcmp(argv[3], "cancel") == 0,
    };
    if (peer.usb < 0)
        fail("open Linux raw gadget");
    struct usb_raw_init init = { .driver_name = "dummy_udc", .speed = USB_SPEED_HIGH };
    if (strlen(argv[1]) >= sizeof(init.device_name))
        return 2;
    memcpy(init.device_name, argv[1], strlen(argv[1]) + 1);
    if (ioctl(peer.usb, USB_RAW_IOCTL_INIT, &init) < 0 || ioctl(peer.usb, USB_RAW_IOCTL_RUN, 0) < 0)
        fail("start Linux raw gadget");
    for (;;) {
        struct control_event event = { .length = sizeof(event.setup) };
        if (ioctl(peer.usb, USB_RAW_IOCTL_EVENT_FETCH, &event) < 0) {
            if (errno == EINTR) continue;
            fail("receive USB control event");
        }
        if (event.type != USB_RAW_EVENT_CONTROL)
            continue;
        unsigned int value = le16toh(event.setup.wValue), length = le16toh(event.setup.wLength);
        int result;
        if ((event.setup.bRequestType & USB_TYPE_MASK) == USB_TYPE_STANDARD)
            result = standard(&peer, &event.setup, value, length);
        else if (event.setup.bRequestType == 0x21 || event.setup.bRequestType == 0xa1)
            result = dfu_request(&peer, &event.setup, value, length);
        else
            result = stall(&peer);
        if (result < 0 && errno != EINTR && errno != ESHUTDOWN && errno != ECONNRESET) {
            fprintf(stderr, "USB control request %02x/%02x (%u, %u) failed\n",
                event.setup.bRequestType, event.setup.bRequest, value, length);
            fail("answer USB control request");
        }
    }
}
