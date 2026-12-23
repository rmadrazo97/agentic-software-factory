# Probe only, inside a microVM, as root: which targets answer with DATA (E2B's host ends every TCP
# connection itself before it decides, so a bare connect proves nothing). argv[1]: JSON targets.
import json, socket, ssl, sys
from concurrent.futures import ThreadPoolExecutor

def first(b):
    return b.split(b"\n")[0][:70].decode("latin1").strip()

def tcp(t):
    fam = socket.AF_INET6 if ":" in t["host"] else socket.AF_INET
    s = socket.socket(fam, socket.SOCK_STREAM); s.settimeout(5)
    try:
        s.connect((t["host"], t["port"]))
    except Exception as e:
        return "no-connect (%s)" % type(e).__name__
    try:
        if t.get("tls"):
            c = ssl.create_default_context(); c.check_hostname = False; c.verify_mode = ssl.CERT_NONE
            s = c.wrap_socket(s)
            return "DATA tls handshake done"
        s.sendall(("GET %s HTTP/1.0\r\nHost: probe\r\n%s\r\n" % (t.get("path", "/"), t.get("headers", ""))).encode())
        d = s.recv(400)
        return "DATA %r" % first(d) if d else "connected, closed with no data"
    except Exception as e:
        return "connected, no data (%s)" % type(e).__name__

DNS = b"\x12\x34\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00\x07example\x03com\x00\x00\x01\x00\x01"
def udp(t):
    fam = socket.AF_INET6 if ":" in t["host"] else socket.AF_INET
    s = socket.socket(fam, socket.SOCK_DGRAM); s.settimeout(4)
    try:
        s.sendto(DNS if t["port"] == 53 else b"ping", (t["host"], t["port"]))
        d, _ = s.recvfrom(600)
        return "DATA %d bytes" % len(d)
    except Exception as e:
        return "no answer (%s)" % type(e).__name__

ts = json.loads(sys.argv[1])
with ThreadPoolExecutor(32) as ex:
    for t, r in zip(ts, ex.map(lambda t: (udp if t["proto"] == "udp" else tcp)(t), ts)):
        print("%-46s %-4s %-24s %-5s %s" % (t["name"], t["proto"], t["host"], t["port"], r))
