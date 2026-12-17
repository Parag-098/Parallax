"""Private acceptance-only launcher. Runs as the test user in a delegated service."""
import json
import os
import socket
import struct
import subprocess
import sys
import threading

base, commit = sys.argv[1:]
server = base + '/server/bin/' + commit + '/bin/code-server'
allowed = {'--host=127.0.0.1', '--port=0', '--use-host-proxy', '--without-browser-env-var',
           '--disable-websocket-compression', '--accept-server-license-terms', '--disable-telemetry',
           '--telemetry-level=off'}


def serve(connection):
    try:
        _, uid, _ = struct.unpack('3i', connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
        if uid != os.getuid():
            return
        header = bytearray()
        while len(header) < 16384:
            byte = connection.recv(1)
            if byte == b'\n':
                break
            if not byte:
                return
            header.extend(byte)
        else:
            return
        args = json.loads(header)
        if (not isinstance(args, list) or len(args) > 12 or not all(isinstance(arg, str) and
                (arg in allowed or (arg.startswith('--connection-token=') and len(arg) < 200 and
                 all(c.isalnum() or c in '-=' for c in arg.split('=', 1)[1]))) for arg in args)):
            return
        subprocess.Popen([server, *args, '--extensions-dir', base + '/server/extensions',
                          '--server-data-dir', base + '/server/data'],
                         stdin=connection, stdout=connection, stderr=connection, close_fds=True).wait()
    except (OSError, ValueError, TypeError):
        pass
    finally:
        connection.close()


listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
listener.bind(base + '/broker.sock')
os.chmod(base + '/broker.sock', 0o600)
listener.listen(4)
while True:
    connection, _ = listener.accept()
    threading.Thread(target=serve, args=(connection,), daemon=True).start()
