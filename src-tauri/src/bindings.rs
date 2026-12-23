use tauri_specta::{Builder, collect_commands};

use crate::commands;
use crate::{
    file_resource_commands, host_bridge, lifecycle, media_protocol, recovery, system_commands,
};

pub fn builder() -> Builder<tauri::Wry> {
    Builder::new()
        .commands(collect_commands![
            crate::global_send::configure_global_send,
            crate::global_send::open_global_send_settings,
            crate::global_send::set_global_send_target,
            crate::file_commands::save_text_export,
            crate::fixture_commands::offline_fixture,
            crate::file_commands::save_sample_project_artifact,
            crate::file_commands::host_save_chart_svg,
            file_resource_commands::choose_file_resource,
            crate::transfer_drop::claim_transfer_drop,
            crate::lan_file_commands::choose_lan_transfer_source,
            crate::lan_file_commands::read_lan_transfer_sample,
            crate::lan_file_commands::release_lan_transfer_source,
            crate::lan_file_commands::send_lan_transfer_source,
            media_protocol::media_resolve,
            media_protocol::media_release,
            commands::client_state_read,
            commands::client_state_save,
            commands::apply_host_settings_effects,
            host_bridge::host_attachment,
            host_bridge::host_local_attachment,
            host_bridge::host_connect_device,
            host_bridge::host_connection_sequence_intent,
            host_bridge::browser_access::host_browser_access,
            host_bridge::lan::host_lan_access,
            host_bridge::lan::host_manage_serial_bridge,
            host_bridge::lan::host_select_lan_route,
            host_bridge::virtual_serial_pairs::host_list_virtual_serial_pairs,
            host_bridge::virtual_serial_pairs::host_change_virtual_serial_pair,
            host_bridge::firmware::host_firmware_recipes,
            host_bridge::firmware::host_start_firmware,
            host_bridge::firmware::host_firmware_operation,
            host_bridge::firmware::host_usb_dfu_profiles,
            host_bridge::firmware::host_usb_dfu_targets,
            host_bridge::firmware::host_start_usb_dfu,
            host_bridge::firmware::host_open_ocd_profiles,
            host_bridge::firmware::host_open_ocd_adapters,
            host_bridge::firmware::host_open_ocd_target,
            host_bridge::firmware::host_start_open_ocd,
            host_bridge::session_takeover::host_takeover_session,
            host_bridge::session_takeover::host_decide_browser_takeover,
            host_bridge::document_intents::host_apply_document_intent,
            host_bridge::document_intents::host_open_command_library,
            host_bridge::node_intents::host_apply_node_intent,
            host_bridge::node_intents::market::host_search_node_market,
            host_bridge::node_intents::market::host_cancel_node_market_install,
            host_bridge::script_intent::host_run_confirmed_script,
            host_bridge::credential_intent::host_send_confirmed_credential,
            host_bridge::credential_intent::host_run_confirmed_credential_sequence,
            host_bridge::credential_intent::host_save_serial_credential,
            host_bridge::script_intent::host_script_debug,
            crate::node_view::host_open_node_view,
            crate::node_view::host_close_node_view,
            host_bridge::host_request,
            host_bridge::host_subscribe,
            host_bridge::host_unsubscribe,
            host_bridge::host_raw_request,
            host_bridge::host_raw_subscribe,
            host_bridge::host_raw_unsubscribe,
            host_bridge::host_delivery_ack,
            commands::open_other_window,
            commands::recover_main_window,
            crate::session_window::open_session_window,
            crate::session_window::confirm_session_window,
            commands::complete_frontend_startup,
            commands::get_window_geometry,
            commands::set_window_size,
            commands::reset_window_geometry,
            commands::get_desktop_status,
            commands::announce_accessibility,
            commands::present_background_rule_alert,
            commands::restore_rule_alert_window,
            commands::get_autostart_enabled,
            commands::set_autostart_enabled,
            commands::record_frontend_error,
            commands::get_diagnostics_report,
            crate::diagnostics::save_diagnostics_json,
            commands::check_for_update,
            commands::get_update_snapshot,
            commands::download_and_install_update,
            commands::relaunch_app,
            commands::quit_app,
            lifecycle::set_window_work_state,
            lifecycle::respond_lifecycle,
            system_commands::activation_snapshot,
            system_commands::get_workspace,
            system_commands::save_workspace_route,
            system_commands::restore_workspace,
            system_commands::activate_main,
            recovery::recovery_status,
            recovery::stage_recovery,
        ])
        .typ::<crate::updater::UpdateProgress>()
        .typ::<crate::lifecycle::LifecycleRequest>()
        .typ::<crate::transfer_drop::TransferDrop>()
        .typ::<crate::session_window::SessionWindowRequest>()
}

pub fn export(path: &std::path::Path) -> Result<(), Box<dyn std::error::Error>> {
    builder().export(specta_typescript::Typescript::default(), path)?;
    Ok(())
}

pub fn export_client_defaults(path: &std::path::Path) -> Result<(), Box<dyn std::error::Error>> {
    crate::client_state::export_defaults(path)
}
