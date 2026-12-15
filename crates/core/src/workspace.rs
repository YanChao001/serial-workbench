use crate::{DeviceBinding, Id, ObjectRef, TerminalMode, TextEncoding, U64};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use specta::Type;

mod configuration;
pub use configuration::*;

pub const DEFAULT_SIDEBAR_WIDTH: u16 = 144;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "lowercase")]
pub enum SendDock {
    #[default]
    Bottom,
    Top,
    Left,
    Right,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "lowercase")]
pub enum CollapsedPanel {
    #[default]
    None,
    Send,
    Receive,
}

fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutTemplate {
    pub sidebar_width: u32,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[specta(optional)]
    pub sidebar_width_custom: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[specta(optional)]
    pub sidebar_right: bool,
    #[serde(default, skip_serializing_if = "is_default")]
    #[specta(optional)]
    pub send_dock: SendDock,
    #[serde(default, skip_serializing_if = "is_default")]
    #[specta(optional)]
    pub collapsed_panel: CollapsedPanel,
    pub panel_height: u32,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[specta(optional)]
    pub panel_height_custom: bool,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "FieldColumns")]
    #[specta(type = FieldColumns, optional)]
    pub field_columns: Option<FieldColumns>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FieldColumns {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "column_width"
    )]
    #[schemars(with = "u16", range(min = 64, max = 640))]
    #[specta(type = u16, optional)]
    pub name_width: Option<u16>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "column_width"
    )]
    #[schemars(with = "u16", range(min = 64, max = 640))]
    #[specta(type = u16, optional)]
    pub value_width: Option<u16>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "column_width"
    )]
    #[schemars(with = "u16", range(min = 64, max = 640))]
    #[specta(type = u16, optional)]
    pub unit_width: Option<u16>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "column_width"
    )]
    #[schemars(with = "u16", range(min = 64, max = 640))]
    #[specta(type = u16, optional)]
    pub quality_width: Option<u16>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "column_width"
    )]
    #[schemars(with = "u16", range(min = 64, max = 640))]
    #[specta(type = u16, optional)]
    pub details_width: Option<u16>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[specta(optional)]
    pub hide_unit: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[specta(optional)]
    pub hide_details: bool,
}

fn column_width<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u16>, D::Error> {
    let width = u16::deserialize(d)?;
    if !(64..=640).contains(&width) {
        return Err(serde::de::Error::custom(
            "Column width must be 64 to 640 px",
        ));
    }
    Ok(Some(width))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceChartFormat {
    Json,
    Yaml,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "lowercase")]
pub enum DashboardWidgetKind {
    Value,
    Trend,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DashboardWidget {
    pub field: String,
    pub kind: DashboardWidgetKind,
    /// 4 × 4 网格，从左上角起按行编号。
    #[schemars(range(max = 15))]
    pub slot: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DashboardPage {
    #[schemars(length(min = 1, max = 32))]
    pub name: String,
    #[schemars(length(max = 16))]
    pub widgets: Vec<DashboardWidget>,
}

impl DashboardPage {
    fn valid_for(&self, fields: &[String]) -> bool {
        !self.name.trim().is_empty()
            && self.name.encode_utf16().count() <= 32
            && !self.name.chars().any(char::is_control)
            && self.widgets.len() <= 16
            && self.widgets.iter().enumerate().all(|(index, widget)| {
                widget.slot < 16
                    && fields.contains(&widget.field)
                    && !self.widgets[..index].iter().any(|w| w.slot == widget.slot)
            })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceChartBinding {
    pub format: WorkspaceChartFormat,
    pub definition: String,
    pub fields: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[specta(optional)]
    #[schemars(length(max = 8))]
    pub pages: Vec<DashboardPage>,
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
            || self.pages.len() > 8
            || !self.pages.iter().all(|page| page.valid_for(&self.fields))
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
                sidebar_right: false,
                send_dock: SendDock::Bottom,
                collapsed_panel: CollapsedPanel::None,
                panel_height: 240,
                panel_height_custom: false,
                field_columns: None,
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
            pages: vec![],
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
    fn dashboard_pages_round_trip_and_require_unique_slots_and_bound_fields() {
        use super::WorkspaceChartBinding;
        use serde_json::json;

        let legacy = json!({"format":"json","definition":"{}","fields":["voltage"]});
        let mut chart: WorkspaceChartBinding = serde_json::from_value(legacy.clone()).unwrap();
        assert!(chart.pages.is_empty());
        assert_eq!(serde_json::to_value(&chart).unwrap(), legacy);
        let value = json!({"field":"voltage","kind":"value","slot":0});
        let trend = json!({"field":"voltage","kind":"trend","slot":15});
        let page = json!({"name":"😀".repeat(16),"widgets":[value,trend]});
        let mut document = legacy;
        document["pages"] = json!([page,{"name":"Empty","widgets":[]}]);
        chart = serde_json::from_value(document.clone()).unwrap();
        chart.validate().unwrap();
        assert_eq!(serde_json::to_value(&chart).unwrap(), document);

        chart.pages.resize(8, chart.pages[0].clone());
        chart.validate().unwrap();
        chart.pages.push(chart.pages[0].clone());
        assert!(chart.validate().is_err());
        chart.pages.truncate(1);
        for name in ["  ".into(), "a\nb".into(), "😀".repeat(17)] {
            chart.pages[0].name = name;
            assert!(chart.validate().is_err());
        }
        chart.pages[0].name = "Live".into();
        for slot in [0, 16] {
            chart.pages[0].widgets[1].slot = slot;
            assert!(chart.validate().is_err());
        }
        chart.pages[0].widgets[1].slot = 15;
        chart.fields[0] = "current".into();
        assert!(chart.validate().is_err());
        document["pages"][0]["widgets"][0]["kind"] = json!("unknown");
        assert!(serde_json::from_value::<WorkspaceChartBinding>(document).is_err());
    }

    #[test]
    fn field_columns_preserve_explicit_sizes_and_reject_invalid_layouts() {
        use serde_json::json;

        for key in [
            "nameWidth",
            "valueWidth",
            "unitWidth",
            "qualityWidth",
            "detailsWidth",
        ] {
            for width in [64, 640] {
                let saved = json!({(key): width});
                let columns: super::FieldColumns = serde_json::from_value(saved.clone()).unwrap();
                assert_eq!(serde_json::to_value(columns).unwrap(), saved);
            }
            for width in [
                json!(63),
                json!(641),
                json!(125.5),
                json!("128"),
                json!(null),
            ] {
                assert!(
                    serde_json::from_value::<super::FieldColumns>(json!({(key): width})).is_err()
                );
            }
        }
        let mut layout = json!({"sidebarWidth": 144, "panelHeight": 240});
        for columns in [
            json!(null),
            json!({"hideQuality": true}),
            json!({"hideUnit": 1}),
        ] {
            layout["fieldColumns"] = columns;
            assert!(serde_json::from_value::<LayoutTemplate>(layout.clone()).is_err());
        }
    }

    #[test]
    fn panel_docking_round_trips_without_changing_legacy_layouts() {
        use super::{CollapsedPanel, SendDock};
        use serde_json::json;

        let legacy = json!({"sidebarWidth": 144, "panelHeight": 240});
        let layout: LayoutTemplate = serde_json::from_value(legacy.clone()).unwrap();
        assert_eq!(layout.send_dock, SendDock::Bottom);
        assert_eq!(layout.collapsed_panel, CollapsedPanel::None);
        for dock in ["bottom", "top", "left", "right"] {
            for collapsed in ["none", "send", "receive"] {
                let mut input = legacy.clone();
                input["sendDock"] = json!(dock);
                input["collapsedPanel"] = json!(collapsed);
                let parsed: LayoutTemplate = serde_json::from_value(input).unwrap();
                let mut expected = legacy.clone();
                if dock != "bottom" {
                    expected["sendDock"] = json!(dock);
                }
                if collapsed != "none" {
                    expected["collapsedPanel"] = json!(collapsed);
                }
                assert_eq!(serde_json::to_value(parsed).unwrap(), expected);
            }
        }
        for key in ["sendDock", "collapsedPanel"] {
            for invalid in [json!(null), json!(1), json!("both"), json!(false)] {
                let mut input = legacy.clone();
                input[key] = invalid;
                assert!(serde_json::from_value::<LayoutTemplate>(input).is_err());
            }
        }
    }

    #[test]
    fn sidebar_docking_defaults_to_left_and_only_accepts_booleans() {
        use serde_json::json;

        let legacy = json!({"sidebarWidth": 224, "panelHeight": 240});
        let mut saved = legacy.clone();
        let left: LayoutTemplate = serde_json::from_value(saved.clone()).unwrap();
        assert!(!left.sidebar_right);
        saved["sidebarRight"] = json!(false);
        let explicit: LayoutTemplate = serde_json::from_value(saved.clone()).unwrap();
        assert_eq!(explicit, left);
        assert_eq!(serde_json::to_value(explicit).unwrap(), legacy);
        saved["sidebarRight"] = json!(true);
        let right: LayoutTemplate = serde_json::from_value(saved.clone()).unwrap();
        assert!(right.sidebar_right);
        assert_eq!(serde_json::to_value(right).unwrap(), saved);
        for invalid in [json!(null), json!(1), json!("true")] {
            saved["sidebarRight"] = invalid;
            assert!(serde_json::from_value::<LayoutTemplate>(saved.clone()).is_err());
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
