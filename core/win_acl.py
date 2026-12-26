"""Private-file and private-directory permissions for local secrets.

This module is the single production entry point for local filesystem
permissions.  ``os.chmod(path, 0o600)`` does not create a Windows DACL, so on
Windows a file can inherit (or accumulate) an empty or permissive access list
even though the Python code asks for owner-only access.  Every sensitive local
object therefore goes through this module, which applies one complete protected
DACL atomically through the Win32 ``SetFileSecurityW`` API instead of the old
"remove inheritance, then grant" sequence that could leave an empty DACL behind.

Two rules keep the protection from being undone:

* Directories are protected with ``OICI`` inheritance, so files created later
  inherit the private DACL instead of the parent directory's inherited access.
* Protection is re-verified instead of assumed.  :func:`ensure_private_tree`
  re-walks the whole tree and re-applies the private ACL, so a permissive file
  added or loosened after the first scan is still caught.  Hot paths use
  :func:`ensure_private_directory` to verify only the root.

Repairs change only the access control list.  A damaged ``binding.key`` is made
readable again without rotating or rewriting its bytes, so existing HMAC
bindings and managed backups stay valid.

Failure semantics are deliberate: the ``secure_*``/``repair_*`` helpers are
best-effort and report success with a boolean so a cosmetic ACL problem cannot
stop the local service, while the ``protect_*``/``ensure_*`` helpers raise a
``RuntimeError`` because callers use them to establish a container they rely on.
"""

from __future__ import annotations

import ctypes
import logging
import os
import stat as stat_module
import threading
from ctypes import wintypes
from pathlib import Path

LOGGER = logging.getLogger("nexora.win_acl")

_SYSTEM_SID = "S-1-5-18"              # NT AUTHORITY\SYSTEM
_ADMINISTRATORS_SID = "S-1-5-32-544"  # BUILTIN\Administrators

_OWNER_SECURITY_INFORMATION = 0x00000001
_DACL_SECURITY_INFORMATION = 0x00000004
_PROTECTED_DACL_SECURITY_INFORMATION = 0x80000000

_REPARSE_POINT = getattr(stat_module, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
_TREE_LOCK = threading.Lock()


def _windows_error(action: str) -> RuntimeError:
    code = ctypes.get_last_error()
    return RuntimeError(f"{action}失败：WinError {code} ({ctypes.FormatError(code).strip()})")


def _current_user_sid() -> str:
    """Return the current process user's SID through the Win32 token API."""
    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    advapi32.OpenProcessToken.restype = wintypes.BOOL
    advapi32.GetTokenInformation.argtypes = [
        wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)
    ]
    advapi32.GetTokenInformation.restype = wintypes.BOOL
    advapi32.ConvertSidToStringSidW.argtypes = [wintypes.LPVOID, ctypes.POINTER(wintypes.LPWSTR)]
    advapi32.ConvertSidToStringSidW.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [wintypes.HLOCAL]
    kernel32.LocalFree.restype = wintypes.HLOCAL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL
    token = wintypes.HANDLE()
    if not advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), 0x0008, ctypes.byref(token)):
        raise _windows_error("读取当前 Windows token")
    try:
        size = wintypes.DWORD()
        advapi32.GetTokenInformation(token, 1, None, 0, ctypes.byref(size))
        if ctypes.get_last_error() != 122 or not size.value:
            raise _windows_error("读取当前 Windows SID 大小")
        buffer = ctypes.create_string_buffer(size.value)
        if not advapi32.GetTokenInformation(token, 1, buffer, size, ctypes.byref(size)):
            raise _windows_error("读取当前 Windows SID")

        class SidAndAttributes(ctypes.Structure):
            _fields_ = [("sid", wintypes.LPVOID), ("attributes", wintypes.DWORD)]

        user = ctypes.cast(buffer, ctypes.POINTER(SidAndAttributes)).contents
        text = wintypes.LPWSTR()
        if not advapi32.ConvertSidToStringSidW(user.sid, ctypes.byref(text)):
            raise _windows_error("格式化当前 Windows SID")
        try:
            return text.value
        finally:
            kernel32.LocalFree(text)
    finally:
        kernel32.CloseHandle(token)


def current_user_sid() -> str | None:
    """Return the current process user's SID, or ``None`` when unavailable."""
    if os.name != "nt":
        return None
    try:
        return _current_user_sid()
    except (RuntimeError, OSError, AttributeError):
        return None


def _reject_reparse_point(path: Path) -> None:
    """Refuse links and junctions so ACL changes can never escape the tree."""
    try:
        info = path.lstat()
    except OSError:
        return
    if os.name == "nt":
        if _REPARSE_POINT and info.st_file_attributes & _REPARSE_POINT:
            raise RuntimeError(f"私有路径包含不受支持的链接或重解析点：{path}")
    elif stat_module.S_ISLNK(info.st_mode):
        raise RuntimeError(f"私有路径包含不受支持的链接：{path}")


def _protect(path: Path, *, directory: bool = False, preserve_owner: bool = False) -> None:
    """Apply the private ACL atomically, raising ``RuntimeError`` on failure."""
    _reject_reparse_point(path)
    if os.name != "nt":
        try:
            os.chmod(path, 0o700 if directory else 0o600)
        except OSError as exc:
            raise RuntimeError(f"无法保护本地私有路径：{path}（{exc.strerror or exc}）") from exc
        return
    sid = _current_user_sid()
    if not sid:
        raise RuntimeError("无法读取当前 Windows 用户 SID。")
    inheritance = "OICI" if directory else ""
    sddl = (
        f"O:{sid}D:P(A;{inheritance};FA;;;{sid})"
        f"(A;{inheritance};FA;;;{_SYSTEM_SID})(A;{inheritance};FA;;;{_ADMINISTRATORS_SID})"
    )
    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
        wintypes.LPCWSTR, wintypes.DWORD, ctypes.POINTER(wintypes.LPVOID), ctypes.POINTER(wintypes.DWORD)
    ]
    advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = wintypes.BOOL
    advapi32.SetFileSecurityW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.LPVOID]
    advapi32.SetFileSecurityW.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [wintypes.HLOCAL]
    kernel32.LocalFree.restype = wintypes.HLOCAL
    descriptor = wintypes.LPVOID()
    if not advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW(
        sddl, 1, ctypes.byref(descriptor), None
    ):
        raise _windows_error("创建私有 Windows DACL")
    try:
        # The full protected DACL is applied in one call; there is no temporary
        # inheritance-removal state that can lock out the current user.
        if not advapi32.SetFileSecurityW(
            str(path),
            (0 if preserve_owner else _OWNER_SECURITY_INFORMATION)
            | _DACL_SECURITY_INFORMATION | _PROTECTED_DACL_SECURITY_INFORMATION,
            descriptor,
        ):
            raise _windows_error(f"保护敏感路径 {path}")
    finally:
        kernel32.LocalFree(descriptor)


def protect_private_path(path: Path, *, directory: bool = False) -> Path:
    """Allow only the current user, SYSTEM and Administrators full control."""
    target = Path(os.path.abspath(path.expanduser()))
    _protect(target, directory=directory)
    return target


def ensure_private_directory(path: Path) -> Path:
    """Create ``path`` and protect it with inherited owner-only access."""
    target = Path(os.path.abspath(path.expanduser()))
    target.mkdir(parents=True, exist_ok=True)
    _protect(target, directory=True)
    return target


def _verify_tree(target: Path) -> None:
    _protect(target, directory=True)
    try:
        with os.scandir(target) as iterator:
            entries = list(iterator)
    except OSError as exc:
        raise RuntimeError(f"无法枚举私有目录：{target}（{exc.strerror or exc}）") from exc
    for entry in entries:
        child = Path(entry.path)
        _reject_reparse_point(child)
        try:
            if entry.is_dir(follow_symlinks=False):
                _verify_tree(child)
            else:
                _protect(child)
        except RuntimeError:
            try:
                child.lstat()
            except FileNotFoundError:
                # The child disappeared between enumeration and protection.
                # Any other error means it still exists and must be protected.
                continue
            raise


def ensure_private_tree(path: Path) -> Path:
    """Create and re-verify an app-owned private hierarchy.

    The whole tree is re-protected on every call, so a permissive file added or
    loosened after the first scan is still caught.  Hot paths should use
    :func:`ensure_private_directory` to verify only the root.
    """
    target = Path(os.path.abspath(path.expanduser()))
    target.mkdir(parents=True, exist_ok=True)
    with _TREE_LOCK:
        _verify_tree(target)
    return target


def _readable(path: Path) -> bool:
    try:
        with path.open("rb") as handle:
            handle.read(1)
        return True
    except OSError:
        return False


def secure_private_file(path: Path) -> bool:
    """Restrict ``path`` to the current user, SYSTEM and Administrators.

    Returns ``True`` when permissions were applied and the file is readable.
    This helper never raises: a cosmetic ACL problem must not prevent the local
    service from starting.  Callers that require the file use
    :func:`read_private_bytes`, which raises a clear error.
    """
    path = path.expanduser()
    if not path.is_file():
        return False
    try:
        _protect(path)
    except (RuntimeError, OSError) as exc:
        LOGGER.warning("无法保护本地安全文件 %s：%s", path, exc)
        return False
    return _readable(path)


def repair_private_file(path: Path) -> bool:
    """Repair a Windows DACL that no longer permits the current user to read.

    Only the access list changes; the bytes are never rotated or rewritten.
    """
    path = path.expanduser()
    if not path.is_file():
        return False
    try:
        _protect(path, preserve_owner=True)
    except (RuntimeError, OSError) as exc:
        LOGGER.warning("无法修复本地安全文件 %s：%s", path, exc)
        return False
    return _readable(path)


def create_private_file(path: Path, data: bytes) -> None:
    """Create ``path`` exclusively with owner-only permissions."""
    path = path.expanduser()
    path.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        # Protect the parent first so the exclusive create inherits a private
        # DACL.  A failure here must stop creation instead of letting the
        # payload land under a permissive ACL until secure_private_file runs.
        ensure_private_directory(path.parent)
    try:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return
    with os.fdopen(descriptor, "wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    secure_private_file(path)


def write_private_file(path: Path, data: bytes) -> None:
    """Atomically replace a private file, repairing a damaged DACL first.

    Repairing the existing target is necessary on Windows: an empty protected
    DACL can make even the owner unable to replace the file.  The temporary file
    is created with owner-only permissions so the new contents are never exposed
    under the destination's previous access list.
    """
    path = path.expanduser()
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_file() and os.name == "nt" and not _readable(path) and not repair_private_file(path):
        raise RuntimeError(f"无法修复本地安全文件的访问权限：{path}")
    temporary = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    temporary.unlink(missing_ok=True)
    create_private_file(temporary, data)
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    secure_private_file(path)


def read_private_bytes(path: Path) -> bytes:
    """Read a private file, repairing an unusable Windows DACL once.

    The file is never recreated or rotated: a repair only changes its access
    list, so existing HMAC bindings and managed backups remain valid.
    """
    path = path.expanduser()
    try:
        return path.read_bytes()
    except PermissionError:
        if not repair_private_file(path):
            raise RuntimeError(
                f"无法访问本地安全文件：{path}。请以当前 Windows 用户身份运行 "
                f'icacls "{path}" /grant:r "%USERNAME%":(F) 后重试；'
                "系统不会自动更换密钥，现有备份仍然有效。"
            ) from None
        try:
            return path.read_bytes()
        except OSError as exc:
            raise RuntimeError(f"本地安全文件仍不可读：{path}（{exc.strerror or exc}）。") from exc


def ensure_private_file(path: Path, data: bytes) -> None:
    """Create the file when missing, then repair/harden its permissions."""
    path = path.expanduser()
    if not path.is_file():
        create_private_file(path, data)
    if os.name == "nt" and not _readable(path):
        repair_private_file(path)
    secure_private_file(path)


__all__ = [
    "create_private_file",
    "current_user_sid",
    "ensure_private_directory",
    "ensure_private_file",
    "ensure_private_tree",
    "protect_private_path",
    "read_private_bytes",
    "repair_private_file",
    "secure_private_file",
    "write_private_file",
]
