"""One wake-initiated PCM utterance from Windows' default recording endpoint."""
import array
import base64
import ctypes as c
from ctypes import wintypes as w
import io
import json
import math
import sys
import time
import wave

mm=c.WinDLL('winmm')
class Format(c.Structure):
    _pack_=1
    _fields_=[('tag',w.WORD),('channels',w.WORD),('rate',w.DWORD),('bytes',w.DWORD),('align',w.WORD),('bits',w.WORD),('extra',w.WORD)]
class Header(c.Structure):
    _fields_=[('data',c.c_void_p),('length',w.DWORD),('recorded',w.DWORD),('user',c.c_size_t),('flags',w.DWORD),('loops',w.DWORD),('next',c.c_void_p),('reserved',c.c_size_t)]
def capture():
    fmt=Format(1,1,16000,32000,2,16,0)
    handle=w.HANDLE()
    def check(rc):
        if rc:raise RuntimeError('audio device '+str(rc))
    check(mm.waveInOpen(c.byref(handle),w.DWORD(0xffffffff),c.byref(fmt),0,0,0))
    buffers=[];frames=[];voice=0;last=0
    noise_floor=80.0
    try:
        for i in range(8):
            buf=c.create_string_buffer(1600)
            head=Header(c.addressof(buf),1600,0,0,0,0,None,0)
            check(mm.waveInPrepareHeader(handle,c.byref(head),c.sizeof(head)))
            buffers.append((buf,head))
            check(mm.waveInAddBuffer(handle,c.byref(head),c.sizeof(head)))
        check(mm.waveInStart(handle))
        print(json.dumps({'kind':'listening'}),flush=True)
        start=time.monotonic()
        while time.monotonic()-start<10:
            buf,head=buffers[len(frames)%len(buffers)]
            if not head.flags&1:
                time.sleep(.008);continue
            data=buf.raw[:head.recorded];samples=array.array('h',data)
            energy=math.sqrt(sum(x*x for x in samples)/max(1,len(samples)))
            frames.append(data)
            # Keep the onset in the recording, but don't let the 100 ms ready
            # tone by itself arm the end-of-speech timer.
            if len(frames)>5:
                threshold=max(75.0, min(230.0, noise_floor*1.9))
                if energy>threshold:
                    voice+=1
                    last=len(frames)
                else:
                    noise_floor=0.85*noise_floor+0.15*energy
            if voice>=4 and len(frames)-last>=26:break
            check(mm.waveInAddBuffer(handle,c.byref(head),c.sizeof(head)))
        if voice<4:return {'kind':'missed','value':'No speech detected'}
        stream=io.BytesIO()
        with wave.open(stream,'wb') as wav:
            wav.setparams((1,2,16000,0,'NONE',''));wav.writeframes(b''.join(frames))
        return {'kind':'wav','value':base64.b64encode(stream.getvalue()).decode('ascii')}
    finally:
        mm.waveInReset(handle)
        for _,h in buffers:mm.waveInUnprepareHeader(handle,c.byref(h),c.sizeof(h))
        mm.waveInClose(handle)
try:print(json.dumps(capture()),flush=True)
except Exception:print(json.dumps({'kind':'missed','value':'Recording endpoint unavailable'}),flush=True)

