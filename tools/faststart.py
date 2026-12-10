# Rewrites a fragmented MP4 (as Chrome's MediaRecorder writes it) as a plain MP4 with a full sample
# table and moov up front, so players know its length and can seek. usage: python tools/faststart.py in.mp4 out.mp4
import struct, sys

d = open(sys.argv[1], 'rb').read()
u32 = lambda o: struct.unpack_from('>I', d, o)[0]
u64 = lambda o: struct.unpack_from('>Q', d, o)[0]
box = lambda typ, payload: struct.pack('>I4s', 8 + len(payload), typ.encode()) + payload


def boxes(lo, hi):
    while lo < hi:
        size, typ = struct.unpack_from('>I4s', d, lo)
        hdr = 8
        if size == 1:
            size, hdr = u64(lo + 8), 16
        elif size == 0:
            size = hi - lo
        yield typ.decode('latin1'), lo, lo + hdr, lo + size
        lo += size


def child(lo, hi, typ):
    return next((b, e) for t, s, b, e in boxes(lo, hi) if t == typ)


top = list(boxes(0, len(d)))
ftyp = next(d[s:e] for t, s, b, e in top if t == 'ftyp')
mb, me = next((b, e) for t, s, b, e in top if t == 'moov')

trex = {}
for t, s, b, e in boxes(*child(mb, me, 'mvex')):
    if t == 'trex':
        trex[u32(b + 4)] = (u32(b + 12), u32(b + 16), u32(b + 20))  # duration, size, flags

# samples per track id: [offset, size, duration, sync]
samples, clock = {}, {}
for t, s, b, e in top:
    if t != 'moof':
        continue
    for tt, ts, tb, te in boxes(b, e):
        if tt != 'traf':
            continue
        tf = dict((x, (xb, xe)) for x, _, xb, xe in boxes(tb, te))
        hb, _ = tf['tfhd']
        flags, tid = u32(hb) & 0xFFFFFF, u32(hb + 4)
        o = hb + 8
        base = s
        if flags & 1:
            base = u64(o); o += 8
        assert flags & 1 or flags & 0x20000, 'only moof-relative data offsets are handled'
        if flags & 2: o += 4
        dur, size, sflags = trex[tid]
        if flags & 8: dur = u32(o); o += 4
        if flags & 0x10: size = u32(o); o += 4
        if flags & 0x20: sflags = u32(o); o += 4
        fb, _ = tf['tfdt']
        start = u64(fb + 4) if d[fb] == 1 else u32(fb + 4)
        if tid not in samples: print('track', tid, 'first decode time', start)
        out = samples.setdefault(tid, [])
        # a gap or overlap between fragments is absorbed into the previous sample
        if out and start != clock[tid]:
            out[-1][2] += start - clock[tid]
        clock[tid] = start
        rb, _ = tf['trun']
        rflags, n = u32(rb) & 0xFFFFFF, u32(rb + 4)
        o, pos = rb + 8, base
        if rflags & 1: pos += struct.unpack_from('>i', d, o)[0]; o += 4
        first = None
        if rflags & 4: first = u32(o); o += 4
        for i in range(n):
            sd, sz, sf = dur, size, sflags
            if rflags & 0x100: sd = u32(o); o += 4
            if rflags & 0x200: sz = u32(o); o += 4
            if rflags & 0x400: sf = u32(o); o += 4
            if rflags & 0x800: o += 4
            if i == 0 and first is not None: sf = first
            out.append([pos, sz, sd, not sf & 0x10000])
            pos += sz
            clock[tid] += sd


def stbl(stsd, smp, offsets, video):
    stts = []
    for x in smp:
        if stts and stts[-1][1] == x[2]: stts[-1][0] += 1
        else: stts.append([1, x[2]])
    out = stsd
    out += box('stts', struct.pack('>II', 0, len(stts)) + b''.join(struct.pack('>II', *r) for r in stts))
    out += box('stsc', struct.pack('>IIIII', 0, 1, 1, 1, 1))  # one sample per chunk
    out += box('stsz', struct.pack('>III', 0, 0, len(smp)) + b''.join(struct.pack('>I', x[1]) for x in smp))
    out += box('co64', struct.pack('>II', 0, len(offsets)) + b''.join(struct.pack('>Q', x) for x in offsets))
    if video:
        sync = [i + 1 for i, x in enumerate(smp) if x[3]]
        out += box('stss', struct.pack('>II', 0, len(sync)) + b''.join(struct.pack('>I', x) for x in sync))
    return box('stbl', out)


def put_duration(raw, at, value):
    raw = bytearray(raw)
    if raw[8] == 1: struct.pack_into('>Q', raw, 8 + at[1], value)
    else: struct.pack_into('>I', raw, 8 + at[0], value)
    return bytes(raw)


mvhd = next((s, e) for t, s, b, e in boxes(mb, me) if t == 'mvhd')
movie_scale = u32(mvhd[0] + 8 + (20 if d[mvhd[0] + 8] == 1 else 12))
order = [tid for tid in samples]  # data is laid out track by track in this order


def moov(offsets):
    traks, longest = b'', 0
    for t, s, b, e in boxes(mb, me):
        if t != 'trak':
            continue
        tkhd = next((xs, xe) for x, xs, xb, xe in boxes(b, e) if x == 'tkhd')
        tid = u32(tkhd[0] + 8 + (20 if d[tkhd[0] + 8] == 1 else 12))
        mdb, mde = child(b, e, 'mdia')
        mdhd = next((xs, xe) for x, xs, xb, xe in boxes(mdb, mde) if x == 'mdhd')
        scale = u32(mdhd[0] + 8 + (20 if d[mdhd[0] + 8] == 1 else 12))
        media = sum(x[2] for x in samples[tid])
        movie = media * movie_scale // scale
        longest = max(longest, movie)
        mdia = b''
        for x, xs, xb, xe in boxes(mdb, mde):
            if x == 'mdhd': mdia += put_duration(d[xs:xe], (16, 24), media)
            elif x == 'minf':
                minf = b''
                for y, ys, yb, ye in boxes(xb, xe):
                    if y == 'stbl':
                        stsd = next(d[zs:ze] for z, zs, zb, ze in boxes(yb, ye) if z == 'stsd')
                        minf += stbl(stsd, samples[tid], offsets[tid], d[mdb:mde].find(b'vide') >= 0)
                    else: minf += d[ys:ye]
                mdia += box('minf', minf)
            else: mdia += d[xs:xe]
        trak = b''
        for x, xs, xb, xe in boxes(b, e):
            if x == 'tkhd': trak += put_duration(d[xs:xe], (20, 28), movie)
            elif x == 'mdia': trak += box('mdia', mdia)
            else: trak += d[xs:xe]
        traks += box('trak', trak)
    return box('moov', put_duration(d[mvhd[0]:mvhd[1]], (16, 24), longest) + traks)


dummy = {tid: [0] * len(samples[tid]) for tid in order}
head = len(ftyp) + len(moov(dummy)) + 16
offsets, pos = {}, head
for tid in order:
    offsets[tid] = []
    for x in samples[tid]:
        offsets[tid].append(pos)
        pos += x[1]
with open(sys.argv[2], 'wb') as f:
    f.write(ftyp)
    f.write(moov(offsets))
    f.write(struct.pack('>I4sQ', 1, b'mdat', 16 + pos - head))
    for tid in order:
        for x in samples[tid]:
            f.write(d[x[0]:x[0] + x[1]])
for tid in order:
    s = samples[tid]
    print(f'track {tid}: {len(s)} samples, {sum(x[2] for x in s)} ticks, {sum(x[3] for x in s)} sync')
