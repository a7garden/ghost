"""Submit the Host ZIP from CI without passing the app password in argv or logs."""

import errno
import json
import os
import pty
import re
import select
import signal
import sys
import termios
import time


def submit(archive):
    password = os.environ.pop("APPLE_PASSWORD")
    args = ["xcrun", "notarytool", "submit", archive,
            "--apple-id", os.environ["APPLE_ID"], "--team-id", os.environ["APPLE_TEAM_ID"],
            "--wait", "--timeout", "30m", "--output-format", "json"]
    # notarytool reads the secure prompt from its controlling terminal, not stdin.
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp(args[0], args)

    output = bytearray()
    sent = False
    deadline = time.monotonic() + 120
    status = None
    try:
        attrs = termios.tcgetattr(fd)
        attrs[3] &= ~(termios.ECHO | termios.ECHONL)
        termios.tcsetattr(fd, termios.TCSANOW, attrs)
        while True:
            if not sent and time.monotonic() >= deadline:
                raise RuntimeError("Timed out waiting for the notarytool password prompt")
            if not select.select([fd], [], [], 1)[0]:
                continue
            try:
                chunk = os.read(fd, 65536)
            except OSError as error:
                if error.errno == errno.EIO:
                    break
                raise
            if not chunk:
                break
            output.extend(chunk)
            if not sent and re.search(rb"password[^\r\n]*:", output, re.I):
                os.write(fd, password.encode() + b"\n")
                sent = True
        _, status = os.waitpid(pid, 0)
    finally:
        os.close(fd)
        if status is None:
            os.kill(pid, signal.SIGTERM)
            os.waitpid(pid, 0)

    # Do not forward terminal output, including on authentication errors.
    match = re.search(rb"\{[\s\S]*\}\s*$", output)
    if not match:
        raise RuntimeError("Missing Apple notarization receipt")
    receipt = json.loads(match.group())
    print("Host notarization:", receipt.get("id"), receipt.get("status"))
    if status != 0 or receipt.get("status") != "Accepted":
        raise RuntimeError("Apple did not accept the Host submission")


if __name__ == "__main__":
    submit(sys.argv[1])
