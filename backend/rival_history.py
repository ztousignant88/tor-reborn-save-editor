"""Read only the committed cast in the RVL1 trailer of a local save."""
from struct import unpack_from
from .rival_partners import PARTNERS
SECTION_SIZE = 2464
TRIBES = ('','humans','beasts','reptiles','dragons','divine foes','umbra','faeries','phantoms','golems')
MOTIVES = ('','Vendetta','Assassin','Madness')

def section(main):
    # v5–7 extend the three older layouts by 20 committed and 24 pending bytes.
    # v8–10 add five people, five memories and five second companions.
    for size,version in ((4008,8),(4700,9),(5216,10),(2508,5),(3200,6),(3716,7),(SECTION_SIZE,2),(2312,1),(3156,3),(3672,4)):
        at=len(main)-16-size
        if at>=64 and main[at:at+4]==b'RVL1' and unpack_from('<IIII',main,at+4)==(size-16,0x52495641,0,version):
            return at,size,version
    return None

def decode(main):
    found=section(main)
    if not found:return None
    at,size,version=found
    if unpack_from('<5I',main,len(main)-20)!=(0x52495641,65535,0,0xdeadbeef,0):return None
    raw=memoryview(main)[at+16:at+size-4]
    checksum=2166136261
    for v in raw[:-4]:checksum=((checksum^v)*16777619)&0xffffffff
    if checksum!=unpack_from('<I',raw,len(raw)-4)[0]:return None
    seq=unpack_from('<I',raw,8)[0]
    people=[]
    seats=10 if version>=8 else 5
    memories=20+seats*280
    seconds=memories+seats*16
    for i in range(seats):
        start=20+i*280
        p=raw[start:start+280]
        cid,last,stage,meetings,scars=unpack_from('<IIHHH',p)
        if not cid:continue
        name=bytes(p[212:268]).partition(b'\0')[0].decode('utf8','replace')
        traits=[v for v in p[268:274] if v]
        if p[277]>=len(PARTNERS) or not name or not meetings or last>seq or any(v>218 for v in traits):return None
        fate={1:'Withdrew',2:'Survived defeat',3:'Survived poison',4:'Survived a direct hit',
              5:'Escaped by Shift Stone',6:'Fled on foot',7:'Rose from the dead',8:'Left Stilled',
              9:'Changed by Dark magic',10:'Used a Ring of the Dead',11:'Raised by an Ensanguined Rood',
              12:'Windbound after Air magic',13:'Sodden after Water magic',
              14:'Emberlung after Fire magic',15:'The Cairn after Earth magic',16:'The Lodestar after Lightning magic',
              17:'Thin Ice after Ice magic',18:'The Pilgrim after Light magic',19:'The Last Step after a fall',
              20:'The Old Wound after a finisher',21:'The Empty Saddle after losing a beast',
              22:'Escaped by Black Plume',23:'Vanished in smoke'}.get(p[275],'')
        tid=unpack_from('<H',p,18)[0]
        form='Skeleton' if 183<=tid<=190 else 'Ghost' if 191<=tid<=198 else ''
        if 121 in traits and 207<=tid<=210:form='Pumpkinhead'
        legend='The Hollow Man' if 121 in traits else 'The Unburied' if 177 in traits else 'The Twice-Sworn' if 178 in traits else ''
        bond={1:'survived',2:'fallen',3:'recruited',4:'missing'}.get(p[278],'') if p[277] else ''
        memory={}
        if version>=2:
            owner,foe,mark,mode,fear,claims,losses=unpack_from('<III4B',raw,memories+i*16)
            if owner not in (0,cid) or mode>=len(MOTIVES) or fear>=len(TRIBES):return None
            def roster_name(key):
                if not key:return ''
                slot=0 if key==1 else (key>>24)-1
                if not 0<=slot<100:return ''
                offset=0xc6+slot*0x7b5
                if offset+0x7b5>at or not main[offset] or unpack_from('<H',main,offset+59)[0]!=(key&65535):return ''
                # Battle character +4 corresponds to the roster serial at
                # save row +67. The name ID at +63 need not match it.
                if key!=1 and main[offset+67]*37%256!=((key>>16)&255):return ''
                return bytes(main[offset+1:offset+38]).partition(b'\0')[0].decode('utf8','replace')
            memory=dict(motive=MOTIVES[mode],fear=TRIBES[fear],contracts=claims,
                        rivalDefeats=losses,lastFoe=roster_name(foe),mark=roster_name(mark))
        if version>=5:
            _,partner,state=unpack_from('<HBB',raw,seconds+i*4)
            if partner>=len(PARTNERS) or state>4 or (partner and not p[277]):return None
            memory.update(secondAlly=partner,secondLabel=PARTNERS[partner].label,secondBond=('','survived','fallen','recruited','missing')[state])
        if 214 in traits:
            # Match the battle and report without rerolling after a reload.
            roll=((cid*0x85ebca6b)^(stage*0x9e3779b9)^0x3bc18a4d)&0xffffffff or 0x3952b2bf
            roll^=(roll<<13)&0xffffffff
            roll^=roll>>17
            roll^=(roll<<5)&0xffffffff
            memory['ninjutsu']=('Bridle (Silence)','Benumb (Stun)','Envenom (Poison)')[roll%3]
        if 211 in traits:
            # Same stable roll as rv_orb_item, using the original UTF-8 name.
            salt=2166136261
            for byte in bytes(p[212:268]).partition(b'\0')[0]:
                salt=((salt^byte)*16777619)&0xffffffff
            roll=((cid*0x85ebca6b)^(stage*0x9e3779b9)^salt^0xaf107b89)&0xffffffff or 0x3952b2bf
            roll^=(roll<<13)&0xffffffff
            roll^=roll>>17
            roll^=(roll<<5)&0xffffffff
            memory['orb']=('Void','Gale','Dust','Storm','Cataract','Inferno','Black Ice','Radiant','Gloom')[roll%9]+' Orb'
        people.append(dict(id=cid,seat=i+1,name=name,job=p[22],origin=stage,meetings=meetings,lastFate=fate,
                           form=form,legend=legend,former=(p[279]&127) if form or legend else 0,bond=bond,
                           falls=scars,traits=traits,woundFamily=((p[274]>>2)&31) if 194 in traits else 0,last=last,level=p[276],ally=p[277],allyLabel=PARTNERS[p[277]].label,**memory))
    return dict(battles=seq,people=sorted(people,key=lambda p:-p['last']))
