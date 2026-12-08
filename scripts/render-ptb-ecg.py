"""Render one real PTB-XL recording for an attributed question image. Requires Pillow."""
import argparse
import array
import re
import sys
from pathlib import Path
from urllib.request import urlopen

from PIL import Image, ImageDraw, ImageFont

VERSION = '1.0.3'
GRID = 10  # pixels per mm; both axes use this scale


def render(record, destination):
    prefix = f'{record:05d}_hr'
    folder = f'{record // 1000 * 1000:05d}'
    url = f'https://physionet.org/files/ptb-xl/{VERSION}/records500/{folder}/{prefix}'
    with urlopen(url + '.hea', timeout=30) as response:
        header = response.read().decode('ascii').splitlines()
    if header[0].split() != [prefix, '12', '500', '5000']:
        raise ValueError('Expected ten seconds of 12 leads sampled at 500 Hz')
    with urlopen(url + '.dat', timeout=30) as response:
        raw = response.read(120001)
    if len(raw) != 120000:
        raise ValueError('Unexpected recording length')
    samples = array.array('h', raw)
    if sys.byteorder != 'little':
        samples.byteswap()
    leads = {}
    for index, line in enumerate(header[1:13]):
        name, fmt, scale, _, _, first, checksum, _, lead = line.split()
        gain = re.fullmatch(r'([\d.]+)\((-?\d+)\)/mV', scale)
        signal = samples[index::12]
        if name != prefix+'.dat' or fmt != '16' or not gain or signal[0] != int(first) or sum(signal)%65536 != int(checksum)%65536:
            raise ValueError('Unsupported signal encoding or checksum mismatch')
        leads[lead.upper()] = [(s-int(gain[2]))/float(gain[1]) for s in signal]
    margin, row_height = 100, 410
    width, height = margin + 250*GRID + 15, 4*row_height + 70
    image = Image.new('RGB',(width,height),'white')
    draw = ImageDraw.Draw(image)
    for x in range(0,width,GRID):
        draw.line((x,0,x,4*row_height),fill='#e9aeb3' if x%(5*GRID)==0 else '#fae2e4')
    for y in range(0,4*row_height+1,GRID):
        draw.line((0,y,width,y),fill='#e9aeb3' if y%(5*GRID)==0 else '#fae2e4')
    font = ImageFont.load_default(size=26)
    rows = [('I','AVR','V1','V4'),('II','AVL','V2','V5'),('III','AVF','V3','V6'),('II',)]
    for row, names in enumerate(rows):
        baseline = row*row_height+row_height//2
        draw.line([(8,baseline),(20,baseline),(20,baseline-10*GRID),(70,baseline-10*GRID),(70,baseline),(85,baseline)],fill='#242630',width=2)
        for column,name in enumerate(names):
            # Four consecutive 2.5 s columns above one continuous 10 s rhythm strip.
            start = column*1250
            stop = start+1250 if len(names)==4 else 5000
            draw.text((margin+column*625,row*row_height+8),name.replace('AV','aV'),font=font,fill='#202029')
            points=[(margin+i*(25*GRID/500),baseline-v*10*GRID) for i,v in enumerate(leads[name][start:stop],start=start)]
            draw.line(points,fill='#15151a',width=2)
    draw.text((margin,4*row_height+18),'25 mm/s     10 mm/mV     PTB-XL '+VERSION+'     Record '+prefix,font=font,fill='#202029')
    image.save(destination,format='PNG',optimize=True)
    print(f'{destination} · Wagner et al., PTB-XL {VERSION}, record {prefix}, CC BY 4.0. Rendered from the original waveform.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('record',type=int)
    parser.add_argument('destination',type=Path)
    args=parser.parse_args()
    if not 1<=args.record<=99999 or args.destination.suffix.lower()!='.png':
        parser.error('Supply a numeric record ID and a PNG destination')
    render(args.record,args.destination)
