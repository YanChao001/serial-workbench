use crate::{DeviceBinding, Id, ObjectRef, TerminalMode, TextEncoding, U64};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use specta::Type;

mod configuration;
pub use configuration::*;

pub const DEFAULT_SIDEBAR_WIDTH: u16 = 144;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutTemplate {
    pub sidebar_width: u32,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[specta(optional)]
    pub sidebar_width_custom: bool,
    pub panel_height: u32,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[specta(optional)]
    pub panel_height_custom: bool,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceView {
    pub id: Id,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub pinned: bool,
    pub receive_mode: TerminalMode,
    pub send_mode: TerminalMode,
    #[serde(default = "crate::settings::default_receive_encoding")]
    #[specta(optional)]
    pub receive_encoding: Option<TextEncoding>,
    #[serde(default)]
    #[specta(optional)]
    pub send_encoding: TextEncoding,
    pub binding_id: Id,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceDocument {
    pub name: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub archived: bool,
    pub views: Vec<WorkspaceView>,
    pub bindings: Vec<DeviceBinding>,
    pub favorite_binding_ids: Vec<Id>,
    pub layout: LayoutTemplate,
    pub captures: Vec<ObjectRef>,
}
impl Default for WorkspaceDocument {
    fn default() -> Self {
        Self {
            // 空名表示尚未命名，客户端只本地化显示，不改写用户名称。
            name: String::new(),
            archived: false,
            views: Vec::new(),
            bindings: Vec::new(),
            favorite_binding_ids: Vec::new(),
            layout: LayoutTemplate {
                sidebar_width: DEFAULT_SIDEBAR_WIDTH.into(),
                sidebar_width_custom: false,
                panel_height: 240,
                panel_height_custom: false,
            },
            captures: Vec::new(),
        }
    }
}
impl WorkspaceDocument {
    pub fn validate(&self) -> crate::HostResult<()> {
        use std::collections::HashSet;
        let invalid = || crate::HostError::new("INVALID_ARGUMENT", "Invalid workspace references");
        let mut bindings = HashSet::new();
        for binding in &self.bindings {
            binding.validate()?;
            if !bindings.insert(&binding.binding_id) {
                return Err(invalid());
            }
        }
        let mut views = HashSet::new();
        for view in &self.views {
            if !views.insert(&view.id) || !bindings.contains(&view.binding_id) {
                return Err(invalid());
            }
        }
        let mut favorites = HashSet::new();
        for favorite in &self.favorite_binding_ids {
            if !favorites.insert(favorite) || !bindings.contains(favorite) {
                return Err(invalid());
            }
        }
        Ok(())
    }
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceSnapshot {
    pub revision: U64,
    pub value: WorkspaceDocument,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceSaveParams {
    pub value: WorkspaceDocument,
}

#[cfg(test)]
mod tests {
    use super::{LayoutTemplate, WorkspaceDocument};

    #[test]
    fn panel_height_distinguishes_legacy_default_from_explicit_240() {
        let mut saved = serde_json::json!({"sidebarWidth": 224, "panelHeight": 240});
        let mut layout: LayoutTemplate = serde_json::from_value(saved.clone()).unwrap();
        assert!(!layout.panel_height_custom);
        assert_eq!(serde_json::to_value(&layout).unwrap(), saved);

        layout.panel_height_custom = true;
        saved["panelHeightCustom"] = true.into();
        assert_eq!(serde_json::to_value(&layout).unwrap(), saved);
        assert_eq!(
            serde_json::from_value::<LayoutTemplate>(saved).unwrap(),
            layout
        );
    }

    #[test]
    fn unnamed_workspace_is_valid_and_round_trips_without_a_display_name() {
        let workspace = WorkspaceDocument::default();
        assert!(workspace.name.is_empty());
        workspace.validate().unwrap();
        let encoded = serde_json::to_vec(&workspace).unwrap();
        assert_eq!(
            serde_json::from_slice::<WorkspaceDocument>(&encoded).unwrap(),
            workspace
        );
    }

    #[test]
    fn a_literal_workspace_name_is_preserved() {
        let workspace = WorkspaceDocument {
            name: "Workspace".into(),
            ..WorkspaceDocument::default()
        };
        let encoded = serde_json::to_vec(&workspace).unwrap();
        assert_eq!(
            serde_json::from_slice::<WorkspaceDocument>(&encoded)
                .unwrap()
                .name,
            "Workspace"
        );
    }
}
