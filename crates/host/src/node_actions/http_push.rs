//! The HTTP Push operator approves one public receiver URL at Host startup.
//! Check normalized arguments before admitting work, including non-UI callers.
use super::{HostError, HostResult, JsonObject, JsonValue, Target};

pub(in super::super) fn authorize(
    package: &str,
    action: &str,
    target: &Target,
    params: &JsonObject,
) -> HostResult<Option<Target>> {
    if !matches!(
        action,
        "swb.market.http-push.preview" | "swb.market.http-push.post"
    ) {
        return Ok(None);
    }
    let approved = std::env::var("SWB_HTTP_PUSH_URL").ok();
    let requested = match params.get("url") {
        Some(JsonValue::String(value)) => Some(value.as_str()),
        _ => None,
    };
    let denied = || HostError::new("PERMISSION_DENIED", "HTTP push destination not approved");
    if package != "swb.market.http-push" || !permits(approved.as_deref(), requested) {
        return Err(denied());
    }
    if action == "swb.market.http-push.preview" {
        return Ok(None);
    }
    let digest = crate::auth::hash(requested.ok_or_else(denied)?.as_bytes());
    Ok(Some(Target {
        kind: "swb.market.http-push:receiver".try_into()?,
        id: digest.as_str().try_into()?,
        ..target.clone()
    }))
}

fn permits(approved: Option<&str>, requested: Option<&str>) -> bool {
    let Some(value) = approved else { return false };
    if requested != Some(value) || value.len() > 2048 || value.contains('\\') {
        return false;
    }
    url::Url::parse(value).is_ok_and(|url| {
        url.as_str() == value
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && (url.scheme() == "https"
                || (url.scheme() == "http"
                    && matches!(url.host_str(), Some("127.0.0.1" | "[::1]"))))
    })
}

#[cfg(test)]
mod tests {
    use super::permits;
    #[test]
    fn requires_the_entire_configured_receiver() {
        let target = Some("https://receiver.example/rx");
        assert!(!permits(None, None));
        assert!(!permits(None, target));
        assert!(!permits(target, None));
        for url in [
            "https://receiver.example/rx/",
            "https://receiver.example:8443/rx",
            "https://other.example/rx",
        ] {
            assert!(!permits(target, Some(url)));
        }
        for url in [
            "https://receiver.example/rx",
            "http://127.0.0.1:8765/rx",
            "http://[::1]/rx",
        ] {
            assert!(permits(Some(url), Some(url)));
        }
    }

    #[test]
    fn rejects_invalid_operator_configuration_even_on_exact_match() {
        for url in [
            "",
            "http://receiver.example/rx",
            "http://localhost/rx",
            "https://user@receiver.example/rx",
            "https://receiver.example/?x",
            "https://receiver.example/#",
            "https://receiver.example:443/rx",
            "https://receiver.example/a/../rx",
            "https://receiver.example/a b",
            "file:///rx",
        ] {
            assert!(!permits(Some(url), Some(url)));
        }
    }
}
