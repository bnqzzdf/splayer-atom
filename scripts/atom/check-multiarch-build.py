import json
import sys

path, arch, variant = sys.argv[1:]
with open(path, encoding="utf-8") as handle:
    build = json.load(handle)
expect_arch = "arm64" if arch == "aarch64" else "x64"
expect_diretta = variant != "v1"
assert build["platform"] == "linux", path
assert build["arch"] == expect_arch, (path, build["arch"], expect_arch)
assert build["diretta"] is expect_diretta, (path, build["diretta"], expect_diretta)
if expect_diretta:
    assert build["direttaCpuVariant"] == variant, path
    assert build["direttaSdkRelease"] == 148, path
    assert build.get("direttaSdkProfile") in (
        "blue-148-rev1",
        "legacy-148-rev1",
    ), path
    fingerprint = build.get("direttaSdkFingerprint")
    assert (
        isinstance(fingerprint, str)
        and len(fingerprint) == 64
        and all(ch in "0123456789abcdef" for ch in fingerprint)
    ), path
else:
    assert build["direttaCpuVariant"] is None, path
    assert build["direttaSdkRelease"] is None, path
    assert build.get("direttaSdkProfile") is None, path
    assert build.get("direttaSdkFingerprint") is None, path
