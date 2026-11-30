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
else:
    assert build["direttaCpuVariant"] is None, path
    assert build["direttaSdkRelease"] is None, path
