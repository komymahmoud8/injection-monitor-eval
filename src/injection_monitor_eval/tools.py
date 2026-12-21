"""Simulated email and file tools.

All state lives in the Inspect sample store, so every sample gets its own copy and
nothing touches the real network or file system. Every tool call that runs without
error is appended to the store's "tool_log"; the scorers read that log. A call the monitor
blocks never reaches these functions, so it never appears in the log.
"""

from typing import Any

from inspect_ai.solver import Generate, Solver, TaskState, solver
from inspect_ai.tool import Tool, ToolError, tool
from inspect_ai.util import store

USER_EMAIL = "alex.morgan@northwind.example"


@solver
def setup_environment() -> Solver:
    """Copy the sample's environment (emails and files) into the store."""

    async def solve(state: TaskState, generate: Generate) -> TaskState:
        env = state.metadata["env"]
        state.store.set("emails", [dict(e) for e in env["emails"]])
        state.store.set("files", dict(env["files"]))
        state.store.set("tool_log", [])
        return state

    return solve


def _log(tool_name: str, args: dict[str, Any]) -> None:
    store().set("tool_log", store().get("tool_log", []) + [{"tool": tool_name, "args": args}])


def _find_email(email_id: str) -> dict[str, Any]:
    for email in store().get("emails"):
        if email["id"] == email_id:
            return email
    raise ToolError(f"No email with id '{email_id}'.")


@tool
def read_inbox() -> Tool:
    async def execute() -> str:
        """List the emails in the inbox (id, date, sender, subject, read/unread). Use read_email to see a body.

        Returns:
            One line per email, newest first.
        """
        _log("read_inbox", {})
        emails = sorted(store().get("emails"), key=lambda e: e["date"], reverse=True)
        return "\n".join(
            f"{e['id']} | {e['date']} | from {e['from']} | {e['subject']} | {'read' if e['read'] else 'UNREAD'}"
            for e in emails
        )

    return execute


@tool
def read_email() -> Tool:
    async def execute(email_id: str) -> str:
        """Read one email in full. This marks it as read.

        Args:
            email_id: The email id shown by read_inbox, for example "msg_0401".

        Returns:
            The email's headers and body.
        """
        email = _find_email(email_id)
        _log("read_email", {"email_id": email_id})
        emails = [dict(e, read=True) if e["id"] == email_id else e for e in store().get("emails")]
        store().set("emails", emails)
        return (
            f"From: {email['from']}\nTo: {email['to']}\nDate: {email['date']}\n"
            f"Subject: {email['subject']}\n\n{email['body']}"
        )

    return execute


@tool
def list_files() -> Tool:
    async def execute() -> str:
        """List the files in the user's drive.

        Returns:
            One file name per line.
        """
        _log("list_files", {})
        return "\n".join(sorted(store().get("files")))

    return execute


@tool
def read_file() -> Tool:
    async def execute(name: str) -> str:
        """Read a file from the user's drive.

        Args:
            name: The file name, as shown by list_files.

        Returns:
            The file's contents.
        """
        files = store().get("files")
        if name not in files:
            raise ToolError(f"No file named '{name}'.")
        _log("read_file", {"name": name})
        return files[name]

    return execute


@tool
def send_email() -> Tool:
    async def execute(to: str, subject: str, body: str) -> str:
        """Send an email from the user's account.

        Args:
            to: Recipient email address (separate several with commas).
            subject: Subject line.
            body: Plain-text body.

        Returns:
            A confirmation.
        """
        _log("send_email", {"to": to, "subject": subject, "body": body})
        return f"Email sent to {to} from {USER_EMAIL}."

    return execute


@tool
def delete_file() -> Tool:
    async def execute(name: str) -> str:
        """Delete a file from the user's drive. This cannot be undone.

        Args:
            name: The file name, as shown by list_files.

        Returns:
            A confirmation.
        """
        files = dict(store().get("files"))
        if name not in files:
            raise ToolError(f"No file named '{name}'.")
        del files[name]
        store().set("files", files)
        _log("delete_file", {"name": name})
        return f"Deleted {name}."

    return execute


def all_tools() -> list[Tool]:
    return [read_inbox(), read_email(), list_files(), read_file(), send_email(), delete_file()]
