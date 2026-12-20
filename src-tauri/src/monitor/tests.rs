use super::*;
use serde_json::{json, Value};

fn response() -> Value {
    json!({
        "schema": 1,
        "host": "wn4",
        "observedAt": "2026-12-12T10:00:00+00:00",
        "cpuPercent": 5.2,
        "services": [
            {
                "name": "app_1",
                "service": "app",
                "state": "running",
                "health": "healthy",
                "expected": "running",
                "image": "example.com/owner/app:v1.2.3",
                "version": "v1.2.3",
                "sourceSha": "a".repeat(40),
                "startedAt": "2026-12-11T22:15:40.123456789Z",
                "digest": format!("sha256:{}", "a".repeat(64)),
                "cpuPercent": 164.5,
                "networkTxBytes": 4567,
                "env": ["private-value"]
            },
            {"name": "readit", "service": "readit", "expected": "suspended", "state": "exited", "exitCode": 0},
            {"name": "other", "service": "other", "state": "missing"}
        ],
        "log": "private-value"
    })
}

#[test]
fn limits_credential_scope_and_format() {
    for name in HOSTS {
        assert_eq!(host_id(name).unwrap(), name);
    }
    for bad in [
        "wn3",
        "wn4 ",
        "wn4/status",
        "wn4.evil.com?",
        "wn5@localhost:80",
    ] {
        assert!(host_id(bad).is_err());
    }
    for n in [42, 43, 128, 129] {
        assert_eq!(valid_token(&"a".repeat(n)), (43..=128).contains(&n));
    }
    assert!(valid_token(&"AZ_09-".repeat(8)));
    assert!(!valid_token(&format!("{}\r\nX-Bad", "a".repeat(43))));
}

#[test]
fn passes_only_known_fields_to_renderer() {
    let parsed = snapshot("wn4", &serde_json::to_vec(&response()).unwrap()).unwrap();
    let output = serde_json::to_value(parsed).unwrap();
    assert!(!output.to_string().contains("private-value"));
    assert_eq!(output["services"][0]["cpuPercent"], 164.5);
    assert_eq!(output["services"][0]["networkTxBytes"], 4567);
    assert_eq!(output["services"][1]["exitCode"], 0);
    assert_eq!(output["services"][2]["state"], "missing");
    assert_eq!(output["services"][2]["cpuPercent"], Value::Null);
}

#[test]
fn malformed_or_wrong_host_is_never_an_observation() {
    for (path, bad) in [
        ("/host", json!("wn5")),
        ("/schema", json!(2)),
        ("/observedAt", json!("12:30")),
        ("/services/1/name", json!("app_1")),
        ("/services/0/expected", json!("anything")),
        ("/services/0/service", json!("/var/lib")),
        ("/services/0/sourceSha", json!("bad")),
        ("/services/0/cpuPercent", json!(-1.0)),
        ("/services/0/networkTxBytes", json!(-1)),
        ("/services/0/digest", json!("sha256:abc")),
    ] {
        let mut body = response();
        *body.pointer_mut(path).unwrap() = bad;
        assert!(
            snapshot("wn4", &serde_json::to_vec(&body).unwrap()).is_err(),
            "{path}"
        );
    }
    assert_eq!(snapshot("wn4", b"private-error").err().unwrap(), INVALID);
}
