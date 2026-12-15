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
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceChartFormat {
    Json,
    Yaml,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceChartBinding {
    pub format: WorkspaceChartFormat,
    pub definition: String,
    pub fields: Vec<String>,
}

impl WorkspaceChartBinding {
    fn validate(&self) -> crate::HostResult<()> {
        // 与字段定义编辑器的 UTF-16 长度和实时图表通道上限一致。
        if self.definition.trim().is_empty()
            || self.definition.encode_utf16().count() > 16_384
            || !(1..=4).contains(&self.fields.len())
            || self.fields.iter().enumerate().any(|(index, id)| {
                !(1..=64).contains(&id.len())
                    || !matches!(id.as_bytes()[0], b'a'..=b'z' | b'A'..=b'Z' | b'_')
                    || !id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
                    || self.fields[..index].contains(id)
            })
        {
            return Err(crate::HostError::new(
                "INVALID_ARGUMENT",
                "Invalid workspace chart binding",
            ));
        }
        Ok(())
    }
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
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "WorkspaceChartBinding")]
    #[specta(type = WorkspaceChartBinding, optional)]
    pub chart: Option<WorkspaceChartBinding>,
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
            if let Some(chart) = &view.chart {
                chart.validate()?;
            }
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
    fn workspace_chart_bounds_match_field_ids_and_editor_limits() {
        let mut chart = super::WorkspaceChartBinding {
            format: super::WorkspaceChartFormat::Yaml,
            definition: "😀".repeat(8192),
            fields: vec!["_a.b-1".into(), "v".repeat(64), "V".into(), "v".into()],
        };
        chart.validate().unwrap();
        chart.definition.push('x');
        assert!(chart.validate().is_err());
        chart.definition = " \n".into();
        assert!(chart.validate().is_err());
        chart.definition = "fields: []".into();
        for fields in [
            vec![],
            vec!["a".into(), "a".into()],
            vec!["a".into(), "b".into(), "c".into(), "d".into(), "e".into()],
            vec!["".into()],
            vec!["a".repeat(65)],
            vec!["1a".into()],
            vec!["a b".into()],
            vec!["a/1".into()],
        ] {
            chart.fields = fields;
            assert!(chart.validate().is_err());
        }
    }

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
