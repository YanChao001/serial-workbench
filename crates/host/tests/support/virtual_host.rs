use serial_workbench_core::*;
use serial_workbench_host::{Host, ipc::HostServer};
use std::sync::Arc;

struct VirtualOnly;

impl serial_workbench_host::device::DeviceProvider for VirtualOnly {
    fn enumerate(&self) -> HostResult<Vec<DeviceDescriptor>> {
        Ok(vec![])
    }

    fn open(
        &self,
        _: &DeviceDescriptor,
        _: &SerialConfiguration,
    ) -> BackendResult<Box<dyn Transport>> {
        panic!("only Virtual Echo is available")
    }
}

pub(crate) async fn virtual_host(server: &HostServer) -> Arc<Host> {
    Arc::new(
        Host::with_device_provider(
            server.store(),
            server.auth(),
            Arc::new(serial_workbench_host::clock::SystemClock::new().unwrap()),
            Arc::new(VirtualOnly),
        )
        .await
        .unwrap(),
    )
}
