"""Pushes (applyImpulse) as the player's own device draws them. After the client 1.26.70:
 packet   0x14f02c0c0 / 0x1440d4cc0  the push goes out at once, as the whole new speed, with the last input worked off
 rewind   0x14643d430 / 0x1494f8100  the speed is put on that tick, the later ticks are done again; old - new place is kept
 offset   0x1494ceb40                 it is added to an offset that only the picture has (4 blocks at most)
          off.y <= 0: catch up with the larger of the player's speed and sqrt(0.2)*|off|; off.y > 0: a fall from that speed
 every tick 0x1468f3080               if catching up is not slower than |off|, the offset is dropped AT ONCE, else shortened
 picture  0x14171bcf0                 between the last two places, each with its offset
"""
import numpy as np
from shake_simulation import Timer
G=.08
class Off:
    def __init__(s): s.o=np.zeros(3);s.p=np.zeros(3);s.on=False;s.r=0;s.v=np.zeros(3)
    def add(s,d,v):
        s.on=True;s.o=s.o+d;q=s.o@s.o;s.r=.2*q
        if s.o[1]<=0: s.r=max(v@v,s.r)
        else: s.v=v.copy()
    def tick(s):
        if not s.on: return
        s.p=s.o.copy();q=s.o@s.o;r=s.r
        if s.o[1]>0: s.v[1]-=.08;r=max(s.v@s.v,r)
        if r>=q: s.on=False;s.o=np.zeros(3);s.p=np.zeros(3)
        else: s.o=s.o*(1-np.sqrt(r/q))
def fall(v,mode):
    y=v[1]
    if mode is None: y=(y-G)*.98
    elif mode=='slow': y=(y-(.01 if y<=0 else G))*.98
    else: y=.784*y+.0098*(mode+1)
    return y
def run(push,mode=None,side=0.,fps=60,phase=20.,secs=8,late=1,seed=0,start=1000,smooth=True):
    """push(i,v)->new speed or None, called on the server after each tick; mode: the effect that is always on
    late: how many ticks the device is ahead at least. returns times, drawn places, places a tick, inputs a server tick"""
    R=np.random.default_rng(seed);st=Timer(0.,0.);ct=Timer(phase,1/60);end=secs*1000
    keep=np.array([.91,1,.91]);acc=np.array([side*.09,0,0])
    def step(x,v):
        x2=x+v;w=v*keep;w[1]=fall(v,mode);return x2,w+acc*1
    X=[np.zeros(3)];V=[np.array([side,0,0.])];fix={}
    sx,sv=X[0].copy(),V[0].copy();net=[];back=[];done=0;queued=0;credit=0;per=[];off=Off();draws=[];lead=[];jumps=[]
    srv=0.;wake=0.;nextf=phase;l=0.;prev=X[0]
    def redo(t):
        for k in range(t,len(X)-1): X[k+1],V[k+1]=step(X[k],fix[k] if k in fix else V[k])
    while min(wake,nextf)<end:
        if wake<=nextf:
            now=wake
            for _ in range(st.advance(now)):
                credit+=1;n=0
                while queued and credit>0: queued-=1;credit-=1;sx,sv=step(sx,sv);done+=1;n+=1
                per.append(n)
                # the script runs after the inputs
                if now>start:
                    w=push(len(per),sv)
                    if w is not None: sv=np.array(w,float);back.append((now+.3,done,sv.copy()))
            while net and net[0]<=now: net.pop(0);queued+=1
            srv=max(srv+5,now-100);wake=max(srv,now)+(R.uniform(.6,2.3) if srv>now else .05)
        else:
            now=nextf;k=ct.advance(now)
            for i in range(k):
                got=[b for b in back if b[0]<=now and b[1]<=len(X)-1-late];back[:]=[b for b in back if not any(b is g for g in got)]
                if got:
                    old=X[-1].copy();c=len(X)-1
                    for _,t,v in got: fix[t]=v
                    redo(min(t for _,t,_ in got));lead.append(c-min(t for _,t,_ in got))
                    d=old-X[-1]
                    if d@d>0: jumps.append(-d);off.add(d,fix.get(c,V[-1])) if smooth else None
                off.tick()
                c=len(X)-1;v=fix[c] if c in fix else V[c]
                a,b=step(X[c],v);X.append(a);V.append(b);net.append(now+.3)
            if len(X)>1:
                a=ct.rem;p=X[-2]+off.p;draws.append((now,*(p+(X[-1]+off.o-p)*a)))
            j=abs(R.normal(0,1));nextf=max(nextf+1000/fps+j-l,now+.5);l=j
    return np.array(draws),np.array(X),np.array(per),dict(lead=np.array(lead),jumps=np.array(jumps))
def shake(D,axis=1,px=180,t0=3000):
    """how unevenly the picture moves from frame to frame, in pixels (sd of the speed times the usual frame)"""
    k=D[:,0]>t0;t=D[k,0];y=D[k,1+axis];s=np.diff(y)/np.diff(t);return s.std()*np.median(np.diff(t))*px
def back(D,axis=1,t0=3000):
    k=D[:,0]>t0;return 100*(np.diff(D[k,1+axis])>1e-4).mean()
def to(u): return lambda i,v:(v[0],u,v[2])
def every(n,u): return lambda i,v:(v[0],u,v[2]) if i%n==0 else None
if __name__=='__main__':
    print('pushed to a speed on every tick, up/down shake in pixels a frame (180 a block, 60 fps)')
    for side in (0,.097):
        print('  sideways %.3f: '%side,'  '.join('%+.3f: %.1f'%(u,shake(run(to(u),side=side)[0])) for u in (.03,.007,0,-.005,-.025)))
    print('pushed to +0.007 every 1, 2, 3 ticks:',' '.join('%.1f'%shake(run(every(n,.007))[0]) for n in (1,2,3)),' (recorded 0.2 2.8 4.0)')
    print('sinking at 0.025: slow falling and a push %.1f, levitation 8 and a push down %.1f'%(shake(run(to(-.025),mode='slow')[0]),shake(run(to(-.025),mode=7)[0])))
