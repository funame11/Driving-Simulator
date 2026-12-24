import http.server,os
os.chdir(os.path.dirname(os.path.abspath(__file__))+'/../..');os.makedirs('.ginza/out',exist_ok=True)
class H(http.server.SimpleHTTPRequestHandler):
    def do_POST(s):
        open('.ginza/out/'+os.path.basename(s.path),'wb').write(s.rfile.read(int(s.headers['Content-Length'])));s.send_response(200);s.end_headers()
    def log_message(s,*a):pass
http.server.ThreadingHTTPServer(('127.0.0.1',8123),H).serve_forever()
