use std::{collections::HashMap, sync::mpsc, time::Duration};

use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_notification::NotificationExt;
use zbus::{blocking::connection::Builder, zvariant::OwnedValue};

use super::{clicked_rule_alert, rule_notification};

const BUS: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";
const WAIT: Duration = Duration::from_secs(5);

struct Delivery {
    id: u32,
    body: String,
    actions: Vec<String>,
    sound: Option<String>,
}

struct Notifications {
    sent: mpsc::Sender<Delivery>,
    next_id: u32,
}

#[zbus::interface(name = "org.freedesktop.Notifications")]
impl Notifications {
    // 参数顺序和类型由桌面通知服务的 Notify 方法规定。
    #[allow(clippy::too_many_arguments)]
    fn notify(
        &mut self,
        _app_name: &str,
        _replaces_id: u32,
        _icon: &str,
        _summary: &str,
        body: String,
        actions: Vec<String>,
        mut hints: HashMap<String, OwnedValue>,
        _timeout: i32,
    ) -> u32 {
        self.next_id += 1;
        self.sent
            .send(Delivery {
                id: self.next_id,
                body,
                actions,
                sound: hints
                    .remove("sound-name")
                    .and_then(|v| String::try_from(v).ok()),
            })
            .unwrap();
        self.next_id
    }
}

#[test]
#[ignore = "requires a private dbus-run-session with SWB_TEST_PRIVATE_NOTIFICATIONS=1"]
fn notification_clicks_keep_rule_identity() {
    assert_eq!(
        std::env::var("SWB_TEST_PRIVATE_NOTIFICATIONS").as_deref(),
        Ok("1")
    );
    assert!(
        std::env::var_os("DBUS_SESSION_BUS_ADDRESS").is_some_and(|address| !address.is_empty())
    );
    let (sent, deliveries) = mpsc::channel();
    let service = Builder::session()
        .unwrap()
        .name(BUS)
        .unwrap()
        .serve_at(PATH, Notifications { sent, next_id: 70 })
        .unwrap()
        .build()
        .unwrap();
    let app = mock_builder()
        .plugin(tauri_plugin_notification::init())
        .build(mock_context(noop_assets()))
        .unwrap();
    let (report, clicks) = mpsc::channel();
    app.notification()
        .on_action(move |action| {
            report.send(clicked_rule_alert(action)).unwrap();
        })
        .unwrap();
    let send = |window, instance, request| {
        rule_notification(
            app.notification().builder(),
            "same alarm",
            window,
            instance,
            request,
        )
        .show()
        .unwrap();
        let delivery = deliveries.recv_timeout(WAIT).unwrap();
        assert_eq!(delivery.body, "same alarm");
        assert_eq!(delivery.actions, ["default", ""]);
        assert_eq!(delivery.sound.as_deref(), Some("message-new-instant"));
        delivery.id
    };
    let first = "00000000-0000-4000-8000-000000000001";
    let second = "00000000-0000-4000-8000-000000000002";
    let a = send("main", 41, Some(first));
    let b = send("secondary", 42, Some(second));
    let unbound = send("main", 41, None);
    let click = |id: u32| {
        service
            .emit_signal(None::<&str>, PATH, BUS, "ActionInvoked", &(id, "default"))
            .unwrap()
    };

    // 同一总线连接顺序投递。用后一个有效点击确认之前的无效信号已处理。
    click(999);
    click(unbound);
    assert!(clicks.recv_timeout(WAIT).unwrap().is_none());
    click(b);
    service
        .emit_signal(None::<&str>, PATH, BUS, "NotificationClosed", &(b, 2u32))
        .unwrap();
    click(b);
    click(a);
    for (window, instance, request) in [("secondary", 42, second), ("main", 41, first)] {
        let alert = clicks.recv_timeout(WAIT).unwrap().unwrap();
        assert_eq!(
            (alert.window.as_str(), alert.instance, alert.id.as_str()),
            (window, instance, request)
        );
    }
    println!("notification service: reverse=2 closed=ignored unknown=ignored unbound=ignored");
}
