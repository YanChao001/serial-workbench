use serial_workbench_core::*;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex, atomic::AtomicBool},
};
use tokio::sync::Notify;

pub(super) struct Entry {
    pub id: Id,
    pub actor: Id,
    pub lease: Option<Id>,
    pub bytes: usize,
}
#[derive(Default)]
pub(super) struct Queue {
    pub entries: VecDeque<Entry>,
    pub active: Option<Entry>,
    pub bytes: usize,
    last_actor: Option<Id>,
}
#[derive(Default)]
pub(super) struct Runtime {
    reservations: Mutex<(usize, usize)>,
    pub queue: Mutex<Queue>,
    pub changed: Notify,
    pub lease: Arc<Mutex<Option<Lease>>>,
    pub(super) file_protocol: Mutex<Option<super::file_protocol::FileProtocolMark>>,
    pub lease_transition: tokio::sync::Mutex<()>,
    pub trial_origin: Mutex<Option<(U64, SerialConfiguration)>>,
    pub closing: AtomicBool,
}
pub(super) struct QueueReservation {
    runtime: Arc<Runtime>,
    bytes: usize,
}
fn check_capacity(count: usize, queued_bytes: usize, incoming: usize) -> HostResult<()> {
    if count >= 128 || queued_bytes.saturating_add(incoming) > 4 * 1024 * 1024 {
        return Err(HostError::new("HOST_BUSY", "Session TX queue is full"));
    }
    Ok(())
}

impl Runtime {
    pub fn reserve(self: &Arc<Self>, bytes: usize) -> HostResult<QueueReservation> {
        let mut current = self
            .reservations
            .lock()
            .map_err(|_| HostError::new("HOST_BUSY", "Queue is unavailable"))?;
        check_capacity(current.0, current.1, bytes)?;
        current.0 += 1;
        current.1 += bytes;
        Ok(QueueReservation {
            runtime: self.clone(),
            bytes,
        })
    }
}
impl Drop for QueueReservation {
    fn drop(&mut self) {
        if let Ok(mut current) = self.runtime.reservations.lock() {
            current.0 -= 1;
            current.1 -= self.bytes;
        }
        self.runtime.changed.notify_waiters();
    }
}
impl Queue {
    pub fn enqueue(&mut self, entry: Entry) -> HostResult<()> {
        check_capacity(
            self.entries.len() + usize::from(self.active.is_some()),
            self.bytes,
            entry.bytes,
        )?;
        self.bytes += entry.bytes;
        self.entries.push_back(entry);
        Ok(())
    }
    pub fn take(&mut self, id: &Id, lease: Option<&Lease>) -> bool {
        if self.active.is_some() {
            return false;
        }
        let mut eligible = self.entries.iter().enumerate().filter(|(_, entry)| {
            lease.is_none_or(|lease| {
                lease.state == LeaseState::Active
                    && entry.lease.as_ref() == Some(&lease.lease_id)
                    && entry.actor == lease.actor_id
            })
        });
        let Some(first) = eligible.next() else {
            return false;
        };
        // 优先轮换到不同的发送者，只有同一发送者可用时保留 FIFO。
        let (position, next) = if self.last_actor.as_ref() == Some(&first.1.actor) {
            eligible
                .find(|(_, entry)| self.last_actor.as_ref() != Some(&entry.actor))
                .unwrap_or(first)
        } else {
            first
        };
        if &next.id != id {
            return false;
        }
        let entry = self.entries.remove(position).expect("queued entry");
        self.last_actor = Some(entry.actor.clone());
        self.active = Some(entry);
        true
    }
    pub fn remove(&mut self, id: &Id) {
        if let Some(position) = self.entries.iter().position(|entry| &entry.id == id) {
            let entry = self.entries.remove(position).expect("queued entry");
            self.bytes -= entry.bytes;
        }
    }
    pub fn finish(&mut self, id: &Id) {
        if self.active.as_ref().is_some_and(|v| &v.id == id) {
            self.bytes -= self.active.take().expect("active entry").bytes;
        } else {
            self.remove(id);
        }
    }
}
pub(super) struct Turn {
    pub runtime: Arc<Runtime>,
    pub id: Id,
}
impl Drop for Turn {
    fn drop(&mut self) {
        if let Ok(mut queue) = self.runtime.queue.lock() {
            queue.finish(&self.id);
        }
        self.runtime.changed.notify_waiters();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queue_rotates_actors_and_preserves_fifo_for_the_same_actor() {
        let mut queue = Queue::default();
        let id = |name: &str| Id::try_from(name).unwrap();
        for (name, actor) in [("a1", "a"), ("a2", "a"), ("b1", "b"), ("a3", "a")] {
            queue
                .enqueue(Entry {
                    id: id(name),
                    actor: id(actor),
                    lease: None,
                    bytes: 1,
                })
                .unwrap();
        }
        assert!(queue.take(&id("a1"), None));
        assert!(!queue.take(&id("b1"), None));
        queue.finish(&id("a1"));
        assert!(!queue.take(&id("a2"), None));
        for name in ["b1", "a2", "a3"] {
            assert!(queue.take(&id(name), None));
            queue.finish(&id(name));
        }
        assert_eq!(queue.bytes, 0);
    }
}
