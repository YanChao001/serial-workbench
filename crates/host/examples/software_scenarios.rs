//! Explicitly run M1 software scenarios; never a workspace-test workload.
#[path = "software_scenarios/client.rs"]
mod client;
#[path = "software_scenarios/containment.rs"]
mod containment;
#[path = "software_scenarios/disk.rs"]
mod disk;
#[path = "software_scenarios/entry.rs"]
mod entry;
#[path = "software_scenarios/evidence.rs"]
mod evidence;
#[path = "software_scenarios/fault_transport.rs"]
mod fault_transport;
#[path = "software_scenarios/formal.rs"]
mod formal;
#[path = "software_scenarios/load.rs"]
mod load;
#[path = "software_scenarios/node_load.rs"]
mod node_load;
#[path = "../tests/support/node_owner_exit.rs"]
#[allow(dead_code)]
mod node_owner_exit;
#[path = "../tests/support/node_package.rs"]
mod node_package;
#[path = "software_scenarios/process.rs"]
mod process;
#[path = "software_scenarios/runner.rs"]
mod runner;
#[path = "software_scenarios/scenarios.rs"]
mod scenarios;
#[path = "software_scenarios/soak.rs"]
mod soak;

fn main() {
    #[cfg(windows)]
    run_on_scenario_stack();
    #[cfg(not(windows))]
    run();
}

#[cfg(windows)]
fn run_on_scenario_stack() {
    // Debug 场景轮询多层 IPC future 时可能超过 MSVC 的默认主线程栈。
    let thread = std::thread::Builder::new()
        .name("software-scenarios".into())
        .stack_size(4 * 1024 * 1024)
        .spawn(run)
        .unwrap_or_else(|error| {
            exit_with_error(&format!("could not start scenario runtime: {error}"))
        });
    thread
        .join()
        .unwrap_or_else(|panic| std::panic::resume_unwind(panic));
}

#[tokio::main]
async fn run() {
    if let Err(error) = entry::run(std::env::args_os().skip(1)).await {
        exit_with_error(&error);
    }
}

fn exit_with_error(error: &str) -> ! {
    eprintln!("software scenarios failed: {error}");
    std::process::exit(1);
}
