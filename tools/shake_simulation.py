"""A small client and server after the game's code (client 1.26.70). No tick is told to miss the effect.
 timer    0x14262d110   whole ms; client asks for steps of 1/60 s, server for none; 0.1 s at most, 10 ticks at most
 server   0x1449db900   wakes on a grid of 5 ms; 0x1420d15c0: first the ticks, then the packets that have come
 inputs   0x149733800 / 0x146440b40 / 0x14d655670 / 0x1420d0d70: +1 credit a tick, -1 an input; a queue is worked off while
          there is credit (in the same tick), an input is thrown away when more wait than there is credit for
 effect   0x149860420: its time goes down once for each input that is worked off, not once a tick
 client   0x1433ed6c0 / 0x14643d430: the effect is put on the tick it was given on and the ticks after it are done again
"""
import numpy as np,heapq
class Timer:
    def __init__(s,now,step): s.last=int(now);s.rem=0.;s.r=0.;s.step=step;s.lost=0
    def advance(s,now):
        n=int(now);dt=(n-s.last)/1000;s.last=n
        if s.step>0:
            r=min(max(s.step-dt+s.r,0),4*s.step);dt=dt-(s.r-r);s.r=r
        dt=max(dt,0)
        if dt>.1: s.lost+=(dt-.1)*20;dt=.1
        p=s.rem+dt*20;t=int(p);s.rem=p-t;return min(t,10)
UP=lambda v:.784*v+.0098*3
AIR=lambda v:(v-(.08 if v>0 else .01))*.98

# how long the effect is given, from what is left of the one before
usual=lambda left:1
prevented=lambda left:2 if left else 1
START=3000 # ms; the rise begins here, with no effect before it
def run(fps=60,phase=0.,secs=20.,credit=100,framejit=1.,sleep=(.6,2.3),seed=0,give=usual,transit=.3,lag=(),phase5=0.,rise=UP):
    """returns for every input: whether the effect was there; and the drawn heights"""
    R=np.random.default_rng(seed);end=secs*1000
    st=Timer(phase5,0.);ct=Timer(phase,1/60)
    ev=[];srv=phase5;frame=phase;lags=list(lag)
    wake=srv;net=[];eff=0;covered=[];per=[];back=[]
    run._l=0
    known={} # client: ticks known to have the effect
    given=[];icon=[];draws=[];pos=[0.];vel=[0.];done=0;thrown=0;queued=0
    # client state: heights are done again from the first tick whose effect changed
    has=[];y=[0.];v=[0.]
    def redo(i):
        del y[i+1:],v[i+1:]
        for k in range(i,len(has)):
            y.append(y[-1]+v[-1]);v.append(rise(v[-1]) if has[k] else AIR(v[-1]))
    nextf=phase
    while min(wake,nextf)<end:
        if wake<=nextf:
            now=wake
            for _ in range(st.advance(now)):
                credit+=1
                # the script gives the effect; the packet carries the last input worked off
                g=give(eff) if now>START else 0;eff=max(eff,g);back.append((now,done,g));given.append(g)
                n=0
                while queued and (credit>0) :
                    while queued>1 and credit<queued-1: queued-=1;thrown+=1
                    queued-=1;credit=max(credit-1,0);covered.append(eff>0);eff=max(eff-1,0);done+=1;n+=1
                per.append(n)
            while net and net[0]<=now: net.pop(0);queued+=1
            srv+=5;srv=max(srv,now-100);wake=max(srv,now)+ (R.uniform(*sleep) if srv>now else 0.05)
        else:
            now=nextf
            k=ct.advance(now)
            # packets from the server: the effect holds for the next `give` inputs after the tick it carries
            first=None
            while back and back[0][0]+transit<=now:
                t,gv=back.pop(0)[1:]
                for j in range(t,t+gv):
                    if not known.get(j):
                        known[j]=1
                        if j<len(has) and not has[j]: has[j]=True;first=j if first is None else min(first,j)
            if first is not None: redo(first)
            for _ in range(k):
                net.append(now+transit);has.append(bool(known.get(len(has))));y.append(y[-1]+v[-1]);v.append(rise(v[-1]) if has[-1] else AIR(v[-1]))
            if len(y)>1: a=ct.rem;icon.append(bool(known.get(len(has))));draws.append((now,y[-2]+(y[-1]-y[-2])*a))
            nextf+=1000/fps;step=abs(R.normal(0,framejit));nextf=max(nextf,now+.5)
            if lags and nextf>lags[0][0]: nextf+=lags[0][1];lags.pop(0)
            # the picture is late now and then, but the grid of the screen stays
            nextf+=step-run._l;run._l=step
    run._l=0
    return np.array(covered),np.array(per),np.array(draws),dict(given=np.array(given),icon=np.array(icon),thrown=thrown,credit=credit,queued=queued)

if __name__=='__main__':
    for name,give in (('before',usual),('after',prevented)):
        for fps in (60,144,240):
            r=[]
            for ph in range(50):
                cov,per,d,i=run(fps,1000+ph,11,give=give,seed=ph);m=~cov[int(np.argmax(cov)):].astype(bool);r.append((100*m.mean(),100*i['icon'].mean()))
            r=np.array(r);print('%-6s %3d fps | inputs without the effect, by the ms between the two clocks: %s | icon seen %.0f%%'%(name,fps,' '.join('%.0f'%x for x in r[::2,0]),r[:,1].max()))
