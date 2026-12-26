import subprocess
import sys
import tempfile
from pathlib import Path


def main():
    root = Path(__file__).parents[1]
    with tempfile.TemporaryDirectory() as tmp:
        vault = Path(tmp) / "vault"
        def run(*args):
            return subprocess.run(
                    [sys.executable, str(root / "profile.py"), *args],
                    check=True, capture_output=True, text=True
                )
        run("init", str(vault))
        run("remember", str(vault), "喜欢先给结论")
        candidate = next((vault / "30 Memory" / "Inbox").glob("*.md"))
        run("confirm", str(vault), candidate.name)
        profile = vault / "10 Profile" / "Profile.md"
        context = vault / "00 Dashboard" / "Current Context.md"
        profile.write_text("---\nai_access: local-only\n---\nprivate-marker\n", encoding="utf-8")
        context.write_text(
            "---\nai_access: summary-only\n---\n## Summary\npublic-summary\n## Detail\nprivate-detail\n",
            encoding="utf-8",
        )
        run("build-context", str(vault))
        generated = (vault / "90 System" / "Indexes" / "ai-context.md").read_text(encoding="utf-8")
        assert "public-summary" in generated
        assert "private-marker" not in generated and "private-detail" not in generated
        run("human3", str(vault))
        run("validate", str(vault))
        assert next((vault / "30 Memory" / "Confirmed").glob("*.md"))
        assert (vault / "90 System" / "Indexes" / "ai-context.md").is_file()
    print("smoke test passed")


if __name__ == "__main__":
    main()

