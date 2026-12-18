"""Independent stdio acceptance using the official Python MCP SDK 1.26.0.

Build the extension first. Run with a separate venv containing mcp==1.26.0.
The fixture is synthetic and the temporary directory is removed on exit.
"""
import asyncio
import hashlib
import importlib.metadata
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

from mcp import ClientSession, StdioServerParameters, types
from mcp.client.stdio import stdio_client

ROOT = Path(__file__).resolve().parent.parent


def inventory(directory):
    result = {}
    for file in directory.rglob("*"):
        if file.is_symlink():
            raise AssertionError("Unexpected fixture symlink")
        if file.is_file():
            result[file.relative_to(directory).as_posix()] = hashlib.sha256(file.read_bytes()).hexdigest()
    return result


async def exercise(node, fixture, data):
    params = StdioServerParameters(
        command=node,
        args=[str(ROOT / "out" / "mcp.js"), "--store", str(fixture / "history"),
              "--workspace", data["workspace"], "--policy", str(fixture / "policy.json")],
    )
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            initialized = await session.initialize()
            assert initialized.serverInfo.name == "parallax-local"
            assert initialized.protocolVersion == "2025-06-18"
            listing = await session.list_tools()
            assert len(listing.tools) == 18
            assert all(tool.annotations and tool.annotations.readOnlyHint is True for tool in listing.tools)

            async def call(name, arguments):
                response = await session.call_tool(name, arguments=arguments)
                assert not response.isError, name
                assert len(response.content) == 1 and isinstance(response.content[0], types.TextContent)
                value = json.loads(response.content[0].text)
                assert value["schemaVersion"] == 1 and value["operation"] == name
                return value["data"]

            async def rejected(name, arguments):
                response = await session.call_tool(name, arguments=arguments)
                assert response.isError is True, name
                text = "".join(getattr(item, "text", "") for item in response.content)
                assert "private/hidden.ts" not in text and "excluded fixture content" not in text

            sid = data["session"]
            assert (await call("sessions", {"limit": 5}))["items"][0]["id"] == sid
            events = await call("events", {"sessionId": sid, "limit": 10})
            assert [item["path"] for item in events["items"]] == ["src/example.ts"]
            assert not (await call("search", {"sessionId": sid, "query": "private"}))["items"]
            assert len((await call("search", {"sessionId": sid, "query": "example"}))["items"]) == 1
            selected = {"sessionId": sid, "sequence": 3, "path": "src/example.ts"}
            assert (await call("preview", selected))["byteLength"] > 0
            assert (await call("historical-content", selected))["text"] == "export const example = 1;\n"
            await rejected("historical-content", {"sessionId": sid, "sequence": 4, "path": "private/hidden.ts"})
            await rejected("preview", {"sessionId": sid, "sequence": 3, "path": "../outside.ts"})
            await rejected("sessions", {"limit": -1})
            await rejected("sessions", {"limit": 5, "unexpected": True})


async def main():
    version = importlib.metadata.version("mcp")
    if version != "1.26.0":
        raise RuntimeError("This acceptance harness requires mcp==1.26.0")
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node.js is required")
    with tempfile.TemporaryDirectory(prefix="parallax-python-mcp-") as temp:
        fixture = Path(temp).resolve()
        seeded = subprocess.run([node, str(ROOT / "scripts" / "mcp-python-sdk-fixture.cjs"), str(fixture)],
                                check=True, capture_output=True, text=True, timeout=30)
        data = json.loads(seeded.stdout)
        before = inventory(fixture / "history")
        await asyncio.wait_for(exercise(node, fixture, data), timeout=60)
        assert inventory(fixture / "history") == before, "History changed during inspection"
    print(f"Python MCP SDK {version}: 18 read-only tools, visibility, invalid input and unchanged storage passed.")


if __name__ == "__main__":
    asyncio.run(main())
