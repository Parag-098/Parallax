"""Forward the isolated WSL launcher connection to its private test broker."""
import json
import os
import socket
import sys
import threading

connection = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
connection.connect(sys.argv[1] + '/broker.sock')
connection.sendall(json.dumps(sys.argv[2:]).encode('utf8') + b'\n')


def forward_input():
    try:
        while True:
            data = os.read(0, 65536)
            if not data:
                return
            connection.sendall(data)
    except OSError:
        return


threading.Thread(target=forward_input, daemon=True).start()
try:
    while True:
        data = connection.recv(65536)
        if not data:
            break
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()
finally:
    connection.close()
