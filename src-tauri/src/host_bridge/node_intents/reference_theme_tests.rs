use super::*;
use serde_json::json;

const PACKAGE: &str = "swb.reference.theme";
const THEME: &str = "swb.reference.theme.bench-teal";

async fn themes(bridge: &DesktopHostBridge, attachment: &AttachResult) -> Vec<NodeThemeEntry> {
    let request = host_query(attachment, "node.themes.list", json!({}));
    let RpcResult::Query(QueryResult::NodeThemes(result)) = success(
        bridge
            .request("main", RpcRequest::Query(request))
            .await
            .unwrap(),
    ) else {
        panic!("Expected the installed Host theme catalog")
    };
    result.themes
}

#[tokio::test]
#[ignore = "requires an installed Host with its runtime and a signed theme"]
async fn native_signed_theme_uses_installed_runtime_through_formal_host() {
    let package = signed_reference("SWB_TEST_SIGNED_THEME_RECEIPT");
    with_formal_host("theme", async move |profile, pid| {
        let bridge = DesktopHostBridge::new(profile);
        let desktop = bridge.attach("main").await.unwrap();
        let attachment = &desktop.attachment;
        let digest = package.archive_sha256.clone();
        let present = |item: &NodeThemeEntry| item.package_id.as_str() == PACKAGE;
        assert!(!themes(&bridge, attachment).await.iter().any(present));
        let revision = install_signed_reference(&bridge, &desktop, package, PACKAGE).await;
        verify_formal_runtime(&bridge, attachment, pid).await;
        let listed = themes(&bridge, attachment).await;
        let theme = listed
            .iter()
            .find(|item| present(item) && item.theme_id.as_str() == THEME)
            .expect("Signed Bench Teal");
        assert_eq!(theme.archive_sha256, digest);
        assert_eq!(theme.accent, "#1A6A73");
        let configuration = || {
            let mut request = host_query(attachment, "swb.reference.theme.configuration", json!({}));
            request.reveal_target.page_id = Id::try_from("settings").unwrap();
            RpcRequest::Query(request)
        };
        let check_configuration = async || {
            let RpcResult::Query(QueryResult::Extension(value)) =
                success(bridge.request("main", configuration()).await.unwrap())
            else {
                panic!("Expected signed theme configuration")
            };
            assert_eq!(json!(value), json!({}));
        };
        check_configuration().await;
        let stale = configuration();
        let disabled = toggle_reference(&bridge, &desktop, &theme.package_id, &digest, revision, false).await;
        assert!(!themes(&bridge, attachment).await.iter().any(present));
        assert_error(
            bridge.request("main", stale).await.unwrap(),
            "UNSUPPORTED_CAPABILITY",
        );
        let restored = toggle_reference(&bridge, &desktop, &theme.package_id, &digest, disabled, true).await;
        let packages = list(&bridge, attachment).await;
        assert_eq!(packages.revision, restored);
        let active = packages.packages.iter().find(|p| p.id == theme.package_id).unwrap();
        assert!(active.enabled && active.source_verified && active.execution_approved);
        assert_eq!(active.archive_sha256, digest);
        let catalog = themes(&bridge, attachment).await;
        assert_eq!(catalog.iter().filter(|entry| present(entry)).collect::<Vec<_>>(), [theme]);
        check_configuration().await;
        eprintln!("theme_installed archive={digest} configuration=true disabled=true stale_denied=true restored=true");
    })
    .await;
}
