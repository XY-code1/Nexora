"""Real NTFS ACL regression coverage for sensitive local state.

The regression that motivated the unified module: ``os.chmod(0o600)`` does not
create a Windows DACL, so a file can inherit an empty or permissive access list
and even its owner can be locked out.  These checks exercise the single
``core.win_acl`` entry point for files, directories, inheritance, repeated and
concurrent calls, reparse points, and a permissive file added after the first
tree scan.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT))

from core.win_acl import ensure_private_directory, ensure_private_tree, protect_private_path

if os.name != "nt":
    print("Windows ACL test skipped on non-Windows")
    raise SystemExit(0)


def powershell_json(script: str, path: Path) -> object:
    environment = os.environ.copy()
    environment["NEXORA_ACL_TEST_PATH"] = str(path)
    result = subprocess.run(
        ["pwsh", "-NoProfile", "-Command", script],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=environment,
    )
    return json.loads(result.stdout.lstrip("\ufeff"))


def allowed_sids(path: Path) -> set[str]:
    value = powershell_json(
        "$acl = Get-Acl -LiteralPath $env:NEXORA_ACL_TEST_PATH; "
        "@($acl.Access | Where-Object AccessControlType -eq Allow | "
        "ForEach-Object { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value }) | "
        "ConvertTo-Json -Compress",
        path,
    )
    return {value} if isinstance(value, str) else set(value)


def acl_summary(path: Path) -> dict[str, object]:
    return dict(powershell_json(
        "$acl = Get-Acl -LiteralPath $env:NEXORA_ACL_TEST_PATH; "
        "[pscustomobject]@{ Protected=$acl.AreAccessRulesProtected; "
        "Owner=([System.Security.Principal.NTAccount]::new($acl.Owner)).Translate("
        "[System.Security.Principal.SecurityIdentifier]).Value } | "
        "ConvertTo-Json -Compress",
        path,
    ))


def grant_everyone(path: Path) -> None:
    subprocess.run(
        ["icacls", str(path), "/grant", "*S-1-1-0:(F)"],
        check=True, capture_output=True,
    )


def make_junction(link: Path, target: Path) -> None:
    subprocess.run(
        ["cmd", "/c", "mklink", "/J", str(link), str(target)],
        check=True, capture_output=True,
    )


current_sid = str(powershell_json("[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value | ConvertTo-Json", Path(".")))
expected = {current_sid, "S-1-5-18", "S-1-5-32-544"}

with tempfile.TemporaryDirectory(prefix="nexora-acl-") as temporary:
    root = Path(temporary) / "private"
    root.mkdir()
    subprocess.run(["icacls", str(root), "/grant", "*S-1-1-0:(OI)(CI)(RX)"], check=True, capture_output=True)
    ensure_private_directory(root)
    assert allowed_sids(root) == expected
    assert acl_summary(root) == {"Protected": True, "Owner": current_sid}

    # Repeated calls are idempotent and keep the same three principals.
    ensure_private_directory(root)
    protect_private_path(root, directory=True)
    assert allowed_sids(root) == expected

    secret = root / "runtime.json"
    secret.write_text('{"token":"synthetic"}', encoding="utf-8")
    protect_private_path(secret)
    assert allowed_sids(secret) == expected
    assert acl_summary(secret) == {"Protected": True, "Owner": current_sid}

    # A file created under a protected directory inherits the private ACL.
    inherited = root / "inherited.txt"
    inherited.write_text("synthetic", encoding="utf-8")
    assert allowed_sids(inherited) == expected

    # Concurrent protection of the same file and tree stays consistent.
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda _number: protect_private_path(secret), range(16)))
    assert allowed_sids(secret) == expected
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda _number: ensure_private_tree(root), range(8)))
    assert allowed_sids(root) == expected
    assert allowed_sids(secret) == expected

    # A permissive file added after the first scan is caught on the next scan.
    loose_dir = root / "loose"
    loose_dir.mkdir()
    ensure_private_tree(loose_dir)
    loose = loose_dir / "loose.txt"
    loose.write_text("synthetic", encoding="utf-8")
    grant_everyone(loose)
    assert allowed_sids(loose) != expected
    ensure_private_tree(loose_dir)
    assert allowed_sids(loose) == expected
    assert acl_summary(loose) == {"Protected": True, "Owner": current_sid}

    # A file whose DACL is loosened in place (no new names) is still re-protected.
    existing = root / "existing.json"
    existing.write_text("synthetic", encoding="utf-8")
    ensure_private_tree(root)
    assert allowed_sids(existing) == expected
    grant_everyone(existing)
    assert allowed_sids(existing) != expected
    ensure_private_tree(root)
    assert allowed_sids(existing) == expected
    assert acl_summary(existing) == {"Protected": True, "Owner": current_sid}

    # Existing legacy trees are migrated recursively.
    legacy = Path(temporary) / "legacy-app-data"
    nested = legacy / "backups" / "snapshot"
    nested.mkdir(parents=True)
    old_secret = nested / "Profile.md"
    old_secret.write_text("synthetic legacy backup", encoding="utf-8")
    subprocess.run(
        ["icacls", str(legacy), "/grant", "*S-1-1-0:(OI)(CI)(RX)"],
        check=True, capture_output=True,
    )
    ensure_private_tree(legacy)
    for existing in (legacy, legacy / "backups", nested, old_secret):
        assert allowed_sids(existing) == expected
        assert acl_summary(existing) == {"Protected": True, "Owner": current_sid}

    # A junction must not pull an outside directory into the protected tree.
    outside = Path(temporary) / "outside"
    outside.mkdir()
    grant_everyone(outside)
    before = allowed_sids(outside)
    junction = root / "junction"
    make_junction(junction, outside)
    try:
        ensure_private_tree(root)
        raise AssertionError("a junction inside the private tree must be rejected")
    except RuntimeError:
        pass
    assert allowed_sids(outside) == before

print("Windows private directory and file ACL tests passed")
