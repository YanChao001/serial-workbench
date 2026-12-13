//! Build as crates/serialloom-core/examples/swb_pair.rs in the pinned
//! RahulP5/SerialLoom checkout c9c9276ee937ad3142be2eb84716b410c270fbd3.
//! No UI, helper service, COM handle, port rename or driver installation.
use serialloom_core::{
    driver::{
        ControlChannel,
        usb::{system, vhci::Vhci},
    },
    usbip::{UsbipServer, VirtualDevice},
};
use std::{
    env,
    error::Error,
    io::{self, Write},
    sync::{Arc, mpsc},
    thread,
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

struct Endpoint {
    serial: String,
    device: Arc<VirtualDevice>,
    slot: i32,
}

fn attach(server: &UsbipServer, controller: &Vhci) -> Result<Endpoint> {
    let id = uuid::Uuid::new_v4().simple().to_string();
    let serial = format!("SL{}", id[..10].to_ascii_uppercase());
    if system::known_serials()?.contains(&serial) || system::com_port_for_serial(&serial).is_some()
    {
        return Err(format!("virtual device identity already exists: {serial}").into());
    }
    let device = server.add_device(&serial);
    let slot = controller.attach("127.0.0.1", server.port(), device.busid())?;
    eprintln!("attached {serial} on virtual hub port {slot}");
    Ok(Endpoint {
        serial,
        device,
        slot,
    })
}

fn assigned_port(endpoint: &Endpoint) -> Result<String> {
    let deadline = Instant::now() + Duration::from_secs(25);
    let serial = &endpoint.serial;
    while Instant::now() < deadline {
        if endpoint.device.is_attached()
            && let Some(name) = system::com_port_for_serial(serial)
            && system::known_serials()?.contains(serial)
        {
            // The system chooses the number. Reject another owner, including
            // a physical device with a coincidentally similar serial suffix.
            let number = name.strip_prefix("COM").and_then(|s| s.parse::<u16>().ok());
            if number.is_none_or(|n| n == 0 || name != format!("COM{n}"))
                || system::com_name_holder(&name, Some(serial)).is_some()
            {
                return Err(format!("unexpected port assignment for {serial}: {name}").into());
            }
            return Ok(name);
        }
        thread::sleep(Duration::from_millis(100));
    }
    Err(format!("Windows did not publish a COM port for {serial}").into())
}

fn bridge(a: &Endpoint, b: &Endpoint) -> Result<()> {
    let port = assigned_port(a)?;
    let peer = assigned_port(b)?;
    if port == peer {
        return Err("both virtual USB devices report the same COM port".into());
    }
    let left = a.device.open_paired()?;
    let right = b.device.open_paired()?;
    let (sender, stop) = mpsc::channel();
    thread::spawn(move || {
        let mut line = String::new();
        let result = io::stdin()
            .read_line(&mut line)
            .map(|n| n == 0 || line.trim() == "stop");
        let _ = sender.send(result);
    });
    let ready = serde_json::json!({"port": port, "peer": peer, "serials": [a.serial, b.serial]});
    writeln!(io::stdout(), "{ready}")?;
    io::stdout().flush()?;
    let deadline = Instant::now() + Duration::from_secs(180);
    let mut bytes = [0u8; 4096];
    loop {
        match stop.try_recv() {
            Ok(result) => {
                return if result? {
                    Ok(())
                } else {
                    Err("expected stop on stdin".into())
                };
            }
            Err(mpsc::TryRecvError::Disconnected) => return Err("stdin reader failed".into()),
            Err(mpsc::TryRecvError::Empty) => {}
        }
        if Instant::now() >= deadline || !a.device.is_attached() || !b.device.is_attached() {
            return Err("virtual pair expired or detached unexpectedly".into());
        }
        for (from, to, target) in [(&left, &right, b), (&right, &left, a)] {
            while let Some(lines) = from.next_line_change() {
                to.set_peer_dtr(lines.dtr);
            }
            let n = from.read(&mut bytes, Duration::from_millis(2))?;
            if n == 0 {
                continue;
            }
            let until = Instant::now() + Duration::from_secs(2);
            while !target.device.is_port_open() && Instant::now() < until {
                thread::sleep(Duration::from_millis(2));
            }
            if !target.device.is_port_open() || to.write_now(&bytes[..n])? != n {
                return Err(format!("incomplete delivery to {}", target.serial).into());
            }
        }
    }
}

fn cleanup(controller: &Vhci, server: &UsbipServer, endpoints: &[Endpoint]) -> Result<()> {
    let mut failed = false;
    for endpoint in endpoints.iter().rev() {
        // A disconnected device no longer owns a reusable controller slot.
        if endpoint.device.is_attached()
            && let Err(error) = controller.detach(endpoint.slot)
        {
            eprintln!("detach {}: {error}", endpoint.serial);
            failed = true;
        }
        server.remove_device(endpoint.device.busid());
    }
    let serials: Vec<_> = endpoints.iter().map(|e| e.serial.clone()).collect();
    if !serials.is_empty() {
        system::remove_usb_devices(Some(&serials))?;
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let remaining = system::known_serials()?;
            if serials
                .iter()
                .all(|s| !remaining.contains(s) && system::com_port_for_serial(s).is_none())
            {
                break;
            }
            if Instant::now() >= deadline {
                return Err("virtual USB device remained after removal".into());
            }
            thread::sleep(Duration::from_millis(100));
        }
    }
    if failed {
        return Err("virtual hub detach failed".into());
    }
    Ok(())
}

fn main() -> Result<()> {
    for (key, expected) in [
        ("GITHUB_ACTIONS", "true"),
        ("RUNNER_ENVIRONMENT", "github-hosted"),
        ("RUNNER_OS", "Windows"),
        ("RUNNER_ARCH", "X64"),
    ] {
        if env::var(key).ok().as_deref() != Some(expected) {
            return Err("this fixture requires a disposable GitHub-hosted Windows x64 VM".into());
        }
    }
    let controller = Vhci::open()?;
    let server = UsbipServer::start()?;
    let mut endpoints = Vec::with_capacity(2);
    let result = (|| {
        endpoints.push(attach(&server, &controller)?);
        endpoints.push(attach(&server, &controller)?);
        bridge(&endpoints[0], &endpoints[1])
    })();
    if let Err(error) = cleanup(&controller, &server, &endpoints) {
        eprintln!("pair cleanup failed: {error}");
        result?;
        return Err(error);
    }
    result
}
