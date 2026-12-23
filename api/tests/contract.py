"""HTTP contract against disposable MariaDB and a local stand-in for Nextcloud."""
import datetime
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import unittest
from urllib.request import urlopen, Request
from urllib.error import HTTPError
from uuid import uuid4


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


class Dav(BaseHTTPRequestHandler):
    files = {}

    def respond(self, code, body=b'', headers={}):
        self.send_response(code)
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def do_MKCOL(self):
        self.respond(201)

    def do_PUT(self):
        self.files[self.path] = self.rfile.read(int(self.headers['Content-Length']))
        self.respond(201)

    def do_MOVE(self):
        path = self.headers['Destination'].split(':33772')[1]
        if path in self.files or self.headers['Overwrite'] != 'F':
            self.respond(412)
            return
        self.files[path] = b''.join(self.files[k] for k in sorted(self.files)
                                    if k.startswith(self.path[:-5]))
        self.respond(201)

    def do_GET(self):
        body = self.files.get(self.path)
        span = re.fullmatch(r'bytes=(\d+)-(\d+)',self.headers.get('Range',''))
        if body is None or not span:
            self.respond(404 if body is None else 200,body or b'')
            return
        first, last = int(span[1]), min(int(span[2]),len(body)-1)
        if first > last:
            self.respond(416,headers={'Content-Range':f'bytes */{len(body)}'})
            return
        self.respond(206,body[first:last+1],{'Content-Range':f'bytes {first}-{last}/{len(body)}'})

    do_HEAD = do_GET

    def do_PROPFIND(self):
        items = ''.join(f'<d:response><d:href>{path}</d:href><d:propstat><d:prop><d:getcontentlength>{len(body)}'
                        '</d:getcontentlength></d:prop></d:propstat></d:response>'
                        for path, body in self.files.items() if path.startswith(self.path))
        self.respond(207,f'<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">{items}</d:multistatus>'.encode())

    def do_POST(self):
        """Stand-in for Mistral. Answers with what it was asked."""
        asked = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.headers['Authorization'] != 'Bearer fixture-key':
            self.respond(401)
            return
        self.respond(200,json.dumps(dict(choices=[dict(message=dict(content=asked))])).encode(),
                     {'Content-Type':'application/json'})


class Contract(unittest.TestCase):
    def call(self, method, path, body=None, token='', expected=200, span=None):
        binary = isinstance(body,bytes)
        req = Request('http://127.0.0.1:33770/api/'+path,
                      data=body if binary or body is None else json.dumps(body).encode(),
                      method=method, headers={'Authorization':'Bearer '+token,'Accept':'application/json',
                      'Content-Type':'application/octet-stream' if binary else 'application/json',
                      **({'Range':span} if span else {})})
        try:
            response = urlopen(req, timeout=25)
        except HTTPError as e:
            response = e
        data = response.read()
        self.assertEqual(expected,response.status,str(data[:120]))
        self.headers = response.headers
        if data and response.headers.get_content_type() == 'application/json':
            return json.loads(data)
        return data

    def account(self):
        return self.call('POST','auth/register',dict(email=f'{uuid4()}@example.org',password='testing-only',
                         displayName='Tester',invite='local-test'),expected=201)['token']

    def test_examples(self):
        call = self.call
        folder = '/remote.php/dav/files/fixture/Kicker-Tracker-Beispiele/'
        blob = bytes(range(256))*40000
        Dav.files.update({folder+'tor.mp4':blob,folder+'tor.json':b'{"corners":[]}',folder+'ham.mp4':b'x',
                          folder+'README.md':b'private'})
        call('GET','examples',expected=401)
        found = {e['id']:e for e in call('GET','examples',token=self.account())['examples']}
        self.assertEqual({'tor','ham'},set(found))
        self.assertEqual(len(blob),found['tor']['bytes'])
        self.assertIsNone(found['ham']['calibration'])
        # The links work without a token, but only unchanged.
        video = found['tor']['video'].removeprefix('/api/')
        self.assertEqual({'corners':[]},call('GET',found['tor']['calibration'].removeprefix('/api/')))
        self.assertEqual(blob,call('GET',video))
        call('GET','examples/tor.mp4',expected=403)
        call('GET',video.replace('tor.mp4','ham.mp4'),expected=403)
        call('GET',video.replace('tor.mp4','README.md'),expected=404)
        self.assertEqual(blob[5:8],call('GET',video,expected=206,span='bytes=5-7'))
        self.assertEqual(f'bytes 5-7/{len(blob)}',self.headers['Content-Range'])
        self.assertEqual(blob[9:9+8388608],call('GET',video,expected=206,span='bytes=9-'))
        call('GET',video,expected=416,span=f'bytes={len(blob)}-')

    def test_table_reader(self):
        call = self.call
        path = 'mistral/v1/chat/completions'
        ask = lambda **changes: dict(dict(model='mistral-5-nano',response_format={'type':'json_schema'},
            messages=[dict(role='user',content=[dict(type='text',text='Read'),
                      dict(type='image_url',image_url='data:image/jpeg;base64,AA')])]),**changes)
        call('GET','mistral',expected=401)
        call('POST',path,ask(),expected=401)
        token = self.account()
        self.assertIs(True,call('GET','mistral',token=token))
        sent = call('POST',path,ask(max_tokens=10**6),token)['choices'][0]['message']['content']
        self.assertEqual(('mistral-5-nano',16000,'Read'),
                         (sent['model'],sent['max_tokens'],sent['messages'][0]['content'][0]['text']))
        call('POST',path,ask(model='mistral-large'),token,400)
        remote = ask()
        remote['messages'][0]['content'][1]['image_url'] = 'https://example.org/a.jpg'
        call('POST',path,remote,token,400)
        for _ in range(29):
            call('POST',path,ask(),token)
        call('POST',path,ask(),token,429)

    def test_tracker(self):
        call = self.call
        cred = dict(email=f'{uuid4()}@example.org',password='testing-only',displayName='Tester')
        call('POST','auth/register',dict(cred,invite='wrong'),expected=403)
        a = call('POST','auth/register',dict(cred,invite='local-test'),expected=201)['token']
        b = call('POST','auth/register',dict(cred,invite='local-test',email=f'{uuid4()}@example.org'),expected=201)['token']
        new = call('POST','auth/login',cred)['token']
        self.assertEqual(call('GET','me',token=new)['email'],cred['email'])
        call('GET','teams',expected=401)
        team = call('POST','teams',{'name':'Club'},a,201)
        route = 'teams/'+team['id']
        joined = call('POST','teams/join',{'code':team['joinCode'].lower()},b)
        self.assertIsNone(joined['joinCode'])
        call('POST',route+'/code',{},b,403)
        self.assertNotEqual(team['joinCode'],call('POST',route+'/code',{},a)['joinCode'])
        p, g = str(uuid4()), str(uuid4())
        player = dict(position='attack',name='Player',createdAt=now(),updatedAt=now(),deleted=False)
        call('PUT','players/'+p,player,a)
        call('PUT','players/'+p,player,b,409)
        self.assertNotIn(p,[r['id'] for r in call('GET','players',token=b)['players']])
        player.update(teamId=team['id'],updatedAt=now())
        call('PUT','players/'+p,player,a)
        older = dict(player,updatedAt='2020-01-01T00:00:00Z',name='Old')
        self.assertEqual(call('PUT','players/'+p,older,b)['name'],'Player')
        common = dict(teamId=team['id'],deleted=False,updatedAt=now())
        game = dict(common,format='1v1',title='Test',playedAt=now(),homeAttackId=p,scoreHome=1,scoreAway=0,data='{}')
        call('PUT','games/'+g,game,a)
        call('PUT','scouting-recordings/'+str(uuid4()),dict(common,playerId=p,title='Clip',team='away',savedAt=now(),data='{}'),a)
        call('PUT','player-notes/'+str(uuid4()),dict(common,playerId=p,gameId=g,kind='strength',area='Passing',text='Test',source='manual',createdAt=now()),a)
        for path,key in [('players','players'),('games','games'),('player-notes','notes'),('scouting-recordings','recordings')]:
            data = call('GET',path,token=b)
            self.assertEqual(len(data[key]),1)
            self.assertEqual(call('GET',path+'?since='+data['serverTime'],token=b)[key],[])
        blob = b'\x1aE\xdf\xa3'+bytes(8388608)
        media = 'media/'+g
        video = 'games/'+g+'/video'
        spec = dict(kind='game',extension='webm',bytes=len(blob),gameId=g)
        call('POST',media,spec,b,403)
        size = call('POST',media,spec,a)['partSize']
        call('PUT',media+'/2',blob[size:],a,409)
        call('PUT',media+'/1',blob[:size],a)
        self.assertEqual(call('POST',media,spec,a)['next'],2)
        self.assertTrue(call('PUT',media+'/2',blob[size:],a)['complete'])
        self.assertTrue(call('GET',video+'/enabled',token=b))
        self.assertEqual(call('GET',video,token=b),blob)
        call('PUT',media+'/1',blob[:size],a,409)
        owner,member = [str(x['userId']) for x in joined['members']]
        call('DELETE',route+'/members/'+owner,None,a,409)
        call('DELETE',route+'/members/'+member,None,a,204)
        call('GET',video,None,b,404)
        call('DELETE',route+'/members/'+owner,None,a,204)
        self.assertIsNone(call('GET','games',token=a)['games'][0]['teamId'])
        deleted = call('PUT','games/'+g,dict(game,teamId=None,deleted=True,updatedAt=now(),data='{"private":true}'),a)
        self.assertEqual((deleted['data'],deleted['title'],deleted['homeAttackId']),('{}','',None))
        call('GET',video,None,a,404)
        call('POST','auth/logout-everywhere',{},a,204)
        call('GET','me',None,new,401)


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1',33772),Dav) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        unittest.main()
