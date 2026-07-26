use assert_cmd::Command;
use predicates::prelude::*;
use std::fs;

#[test]
fn inspect_json_reports_unsupported_api() {
    let fixture = tempfile::tempdir().unwrap();
    fs::create_dir(fixture.path().join("src")).unwrap();
    fs::write(fixture.path().join("package.json"), r#"{"name":"demo","version":"1.0.0","commands":[{"name":"main","title":"Main","mode":"view"}]}"#).unwrap();
    fs::write(
        fixture.path().join("src/main.tsx"),
        r#"import { AI } from "@raycast/api"; export default AI;"#,
    )
    .unwrap();
    Command::cargo_bin("atlas-plugin")
        .unwrap()
        .args([
            "inspect",
            fixture.path().to_str().unwrap(),
            "--format",
            "json",
        ])
        .assert()
        .code(2)
        .stdout(predicate::str::contains("unsupported-api"));
}

#[test]
fn build_and_test_verify_a_signed_package() {
    let fixture = tempfile::tempdir().unwrap();
    fs::create_dir(fixture.path().join("src")).unwrap();
    fs::write(
        fixture.path().join("package.json"),
        r#"{"name":"signed-demo","title":"Signed Demo","version":"1.0.0","author":"Atlas","commands":[{"name":"main","title":"Main","mode":"no-view"}]}"#,
    )
    .unwrap();
    fs::write(
        fixture.path().join("src/main.js"),
        "export default async function main() {}",
    )
    .unwrap();
    let signing_key_path = fixture.path().join("signing-key.hex");
    let public_key_path = fixture.path().join("public-key.hex");
    Command::cargo_bin("atlas-plugin")
        .unwrap()
        .args([
            "keygen",
            "--signing-key",
            signing_key_path.to_str().unwrap(),
            "--public-key",
            public_key_path.to_str().unwrap(),
        ])
        .assert()
        .success();
    assert_eq!(
        fs::read_to_string(&signing_key_path).unwrap().trim().len(),
        64
    );
    assert_eq!(
        fs::read_to_string(&public_key_path).unwrap().trim().len(),
        64
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&signing_key_path)
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
    Command::cargo_bin("atlas-plugin")
        .unwrap()
        .args([
            "keygen",
            "--signing-key",
            signing_key_path.to_str().unwrap(),
            "--public-key",
            public_key_path.to_str().unwrap(),
        ])
        .assert()
        .failure()
        .stderr(predicate::str::contains("refuses to overwrite"));
    let package = fixture.path().join("signed-demo.atlasplugin");
    let second_package = fixture.path().join("signed-demo-2.atlasplugin");

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&signing_key_path, fs::Permissions::from_mode(0o644)).unwrap();
        Command::cargo_bin("atlas-plugin")
            .unwrap()
            .args([
                "build",
                fixture.path().to_str().unwrap(),
                "--output",
                package.to_str().unwrap(),
                "--signing-key",
                signing_key_path.to_str().unwrap(),
                "--key-id",
                "atlas.test",
            ])
            .assert()
            .failure()
            .stderr(predicate::str::contains(
                "must not be accessible by group or other users",
            ));
        fs::set_permissions(&signing_key_path, fs::Permissions::from_mode(0o600)).unwrap();
    }

    Command::cargo_bin("atlas-plugin")
        .unwrap()
        .args([
            "build",
            fixture.path().to_str().unwrap(),
            "--output",
            package.to_str().unwrap(),
            "--signing-key",
            signing_key_path.to_str().unwrap(),
            "--key-id",
            "atlas.test",
        ])
        .assert()
        .success()
        .stdout(predicate::str::contains("signed key_id=atlas.test"));
    Command::cargo_bin("atlas-plugin")
        .unwrap()
        .args([
            "build",
            fixture.path().to_str().unwrap(),
            "--output",
            second_package.to_str().unwrap(),
            "--signing-key",
            signing_key_path.to_str().unwrap(),
            "--key-id",
            "atlas.test",
        ])
        .assert()
        .success();
    assert_eq!(
        fs::read(&package).unwrap(),
        fs::read(second_package).unwrap()
    );

    Command::cargo_bin("atlas-plugin")
        .unwrap()
        .args(["test", package.to_str().unwrap()])
        .assert()
        .failure()
        .stderr(predicate::str::contains("not trusted"));

    Command::cargo_bin("atlas-plugin")
        .unwrap()
        .args([
            "test",
            package.to_str().unwrap(),
            "--trusted-public-key",
            public_key_path.to_str().unwrap(),
            "--key-id",
            "atlas.test",
        ])
        .assert()
        .success()
        .stdout(predicate::str::contains("trust=verified"));
}
