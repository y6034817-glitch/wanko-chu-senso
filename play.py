# Node.jsなしで遊ぶための起動スクリプト(オフラインモード専用)
import http.server, os, webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = 3000

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
                      '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg'}

    def translate_path(self, path):
        first = path.split('?')[0].split('/')[1]
        base = ROOT if first in ('shared', 'content') else os.path.join(ROOT, 'public')
        self.directory = base
        return super().translate_path(path)

    def log_message(self, *args):
        pass

try:
    server = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    url = f'http://localhost:{PORT}'
    print(f'わんこ中戦争: {url}\nこの画面を閉じると終了します。')
    webbrowser.open(url + '/?offline')
    server.serve_forever()
except OSError as e:
    input(f'起動できませんでした: {e}\nEnterで閉じます')
except KeyboardInterrupt:
    pass
