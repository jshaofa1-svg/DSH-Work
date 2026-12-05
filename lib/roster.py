"""Read only dashboard metadata. Skipped JSON strings are never decoded or copied."""
import json
import mmap
import os
import re
import sys
from pathlib import Path

# Match string boundaries without unescaping the contents of unselected fields.
STRING = re.compile(rb'"[^"\\]*(?:\\.[^"\\]*)*"')
TOKEN = re.compile(rb'\s*(?:"[^"\\]*(?:\\.[^"\\]*)*"|[{}\[\],:]|[^"{}\[\],:\s]+)')
WS = re.compile(rb'\s*')
ID = re.compile(rb'"(?:session-[0-9a-f-]{8,48}|sec-[0-9a-f]{8}|[0-9a-f]{8}-[0-9a-f-]{27})"')
LABEL = re.compile(r'[\w\u4e00-\u9fff .:/()（）·+、，-]{1,86}', re.UNICODE)
UNSAFE = re.compile(r'(?i)(?:password|bearer|secret|api.?key|token|sk-|gh[pousr]_|https?://|[a-z\d_]{30,})')
BOT = {'id':'id','name':'label','sectionId':'id','sessionId':'id','segments':[{'sessionId':'id'}]}
SCHEMA = {'mainBotId':'id', 'mainBotIds':['id'], 'sections':[{'id':'id','name':'label'}],'bots':{'*':BOT},
          'rooms':{'*':{'sessions':{'*':'id'},'segments':{'*':[{'sessionId':'id'}]}}},
          'works':{'*':{'from':'id','to':'id','at':'number','open':['id']}},
          'exchanges':[{'from':'id','to':'id','time':'number','privateReply':'bool'}],
          'questions':{'*':{'askedAt':'number'}},
          'secretRequests':{'*':[{'askedAt':'number','status':'enum'}]}}
ENUM = {'pending'}


def project(buf, schema=SCHEMA):
    def read(pos, spec):
        pos = WS.match(buf, pos).end()
        ch = buf[pos]
        if spec is None:
            # Skip by structure only, including nested objects, without copying payloads.
            depth = 0
            while True:
                pos = WS.match(buf, pos).end()
                ch = buf[pos]
                match = TOKEN.match(buf, pos)
                if not match:
                    raise ValueError("invalid JSON token")
                pos = match.end()
                depth += int(ch in (91,123)) - int(ch in (93,125))
                if depth == 0:
                    return None, pos
        if ch in (123,91):
            obj = ch == 123
            end = 125 if obj else 93
            output = {} if obj and isinstance(spec,dict) and '*' not in spec else []
            pos = WS.match(buf,pos+1).end()
            while buf[pos] != end:
                key = None
                if obj:
                    km = STRING.match(buf,pos)
                    if not km: raise ValueError("object key expected")
                    if isinstance(spec,dict) and '*' not in spec:
                        for candidate in spec:
                            if km.end()-pos == len(candidate)+2 and buf[pos+1:km.end()-1] == candidate.encode():
                                key = candidate
                                break
                    child = spec.get(key,spec.get('*')) if isinstance(spec,dict) else None
                    map_id = None
                    if isinstance(spec,dict) and '*' in spec and ID.fullmatch(buf,pos,km.end()):
                        map_id = buf[pos+1:km.end()-1].decode()
                    pos = WS.match(buf,km.end()).end()
                    if buf[pos] != 58: raise ValueError("colon expected")
                    pos += 1
                else:
                    child = spec[0] if isinstance(spec,list) else None
                value,pos = read(pos,child)
                if child is not None:
                    if isinstance(output,dict): output[key] = value
                    elif obj: output.append((map_id,value))
                    else: output.append(value)
                pos = WS.match(buf,pos).end()
                if buf[pos] == end: break
                if buf[pos] != 44: raise ValueError("comma expected")
                pos = WS.match(buf,pos+1).end()
            return output,pos+1
        match = TOKEN.match(buf,pos)
        if not match: raise ValueError("value expected")
        end = match.end()
        if spec=='id':
            return (buf[pos+1:end-1].decode() if ID.fullmatch(buf,pos,end) else None),end
        if ch==34 and (spec in ('label','enum')) and end-pos<=340:
            label=json.loads(buf[pos:end])
            if spec=='enum': return (label if label in ENUM else None),end
            return (label if LABEL.fullmatch(label) and not UNSAFE.search(label) else None),end
        if spec=='number' and end-pos<=16 and buf[pos:end].isdigit(): return int(buf[pos:end]),end
        return (spec=='bool' and buf[pos:end]==b'true') or None,end
    return read(0,schema)[0]


def roster(state):
    sections = [s for s in state['sections'] if s.get('id') and s.get('name')]
    bots, owners, rooms, session_rooms = [], {}, [], {}
    status = {}
    primary = next(iter(state.get('mainBotIds') or []), None) or state.get('mainBotId')
    for key, row in state['bots']:
        bot = row.get('id') or key
        if not bot: continue
        bots.append({'id':bot,'name':row.get('name') or 'Bot','section':None if bot==primary else row.get('sectionId'), 'primary':bot==primary,'sessionId':row.get('sessionId') or bot})
        status[bot] = {'activeAt':0,'openWorks':0,'needsReview':False}
        for sid in [bot,row.get('sessionId'),*(s.get('sessionId') for s in row.get('segments',[]))]:
            if sid: owners[sid]=bot
    for room_id, room in state.get('rooms',[]):
        if room_id: rooms.append({'id':room_id})
        for bot,sid in room.get('sessions',[]):
            if bot and sid:
                owners[sid]=bot
                if room_id: session_rooms[sid]=room_id
        for bot,parts in room.get('segments',[]):
            for part in parts:
                if bot and part.get('sessionId'):
                    owners[part['sessionId']]=bot
                    if room_id: session_rooms[part['sessionId']]=room_id
    for _, work in state.get('works',[]):
        owner=work.get('to') if work.get('to') in status else work.get('from')
        if owner in status:
            status[owner]['activeAt']=max(status[owner]['activeAt'],work.get('at') or 0)
            status[owner]['openWorks']+=len(work.get('open') or [])
    for event in state.get('exchanges',[]):
        if event.get('privateReply'): continue
        for owner in {event.get('from'),event.get('to')}:
            if owner in status: status[owner]['activeAt']=max(status[owner]['activeAt'],event.get('time') or 0)
    for owner, question in state.get('questions',[]):
        if owner in status: status[owner]['needsReview']=True
    for owner, records in state.get('secretRequests',[]):
        if owner in status and any(r.get('status')=='pending' for r in records):status[owner]['needsReview']=True
    for bot in bots: bot['status']=status[bot['id']]
    return {'sections':sections,'bots':bots,'owners':owners,'rooms':rooms,'sessionRooms':session_rooms}

if __name__ == '__main__':
    with open(sys.argv[1], 'rb') as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as buf:
        print(json.dumps(roster(project(buf)),ensure_ascii=False))
