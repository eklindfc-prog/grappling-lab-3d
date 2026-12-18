"""Freeze m13 local shape data before independent topology experiments."""
import runpy,sys
from pathlib import Path
scratch=Path(sys.argv[-1])
sys.argv=['trials','--','m13',str(scratch)]
api=runpy.run_path('scripts/v6_surface_trials.py')
api['fitted']()
import json,numpy as np
from_source=json.loads(Path('v6/exp_m13/trial.json').read_text())
for k in ('reshape_P1','reshape_P2','new_P1'):
    assert json.loads(json.dumps(api['report'][k]))==from_source[k],k
actual=api['capture']()
sources={}
for l in api['lines']:
    for p in (1,2):
        m=api['obj'](l,p)
        sources[m.name]=np.array([[v.co[:] for v in k.data] for k in m.data.shape_keys.key_blocks],dtype=np.float32)
        reference=from_source['samples'][m.name]
        i=api['samples'][l]
        err=api['norm'](actual[l,i,p][:1053]-api['original'][l,i,p]).max()*1000
        assert abs(float(err)-reference['old_mm'])<1e-6
np.savez(scratch/'frozen.npz',**sources)
def run(script,report):
    api['invoke'](script,report) if 'folds' in script else api['invoke'](script,'--measure','--report',report)
    return json.loads(report.read_text())
r=run('scripts/v6_contact_morphs.py',scratch/'m13-contact.json')
folds=run('v6/exp_j11/folds.py',scratch/'m13-folds.json')
assert r['before_detail']==json.loads(Path('v6/exp_m13/contact.json').read_text())['before_detail']
assert folds['frames']==json.loads(Path('v6/exp_m13/folds.json').read_text())['frames']
print('REPRODUCED',r['before'],folds['over150'])
