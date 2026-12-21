"""HTTP contract against disposable MariaDB and a local stand-in for Nextcloud."""
import datetime
import json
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

    def respond(self, code, body=b''):
        self.send_response(code)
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
        self.respond(200 if self.path in self.files else 404,self.files.get(self.path,b''))

    do_HEAD = do_GET


class Contract(unittest.TestCase):
    def call(self, method, path, body=None, token='', expected=200):
        binary = isinstance(body,bytes)
        req = Request('http://127.0.0.1:33770/api/'+path,
                      data=body if binary or body is None else json.dumps(body).encode(),
                      method=method, headers={'Authorization':'Bearer '+token,'Accept':'application/json',
                      'Content-Type':'application/octet-stream' if binary else 'application/json'})
        try:
            response = urlopen(req, timeout=25)
        except HTTPError as e:
            response = e
        data = response.read()
        self.assertEqual(expected,response.status,str(data[:120]))
        if data and response.headers.get_content_type() == 'application/json':
            return json.loads(data)
        return data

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
