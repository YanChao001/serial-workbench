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
        let mut request = host_query(attachment, "swb.reference.theme.configuration", json!({}));
        request.reveal_target.page_id = Id::try_from("settings").unwrap();
        assert!(matches!(
            success(
                bridge
                    .request("main", RpcRequest::Query(request))
                    .await
                    .unwrap()
            ),
            RpcResult::Query(QueryResult::Extension(_))
        ));
        let ActionResult::NodePackageChanged(disabled) = apply(
            &bridge,
            &desktop,
            LocalNodeIntent::SetEnabled {
                expected_revision: revision,
                params: NodePackageSetEnabledParams {
                    id: theme.package_id.clone(),
                    archive_sha256: digest.clone(),
                    enabled: false,
                },
            },
        )
        .await
        else {
            panic!("Expected theme disable receipt")
        };
        assert_eq!(disabled.package.id, theme.package_id);
        assert_eq!(disabled.package.archive_sha256, digest);
        assert!(!disabled.package.enabled);
        assert!(!themes(&bridge, attachment).await.iter().any(present));
        eprintln!("theme_installed archive={digest} configuration=true disabled=true");
    })
    .await;
}
