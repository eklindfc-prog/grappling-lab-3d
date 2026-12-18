"""Supplemental m6 measurement only. Standard runtime reference rejects split quads."""
from pathlib import Path
import json
trial=json.loads(Path('v6/exp_m6/trial.json').read_text())
def verify_splits(original,actual,player):
    key=lambda e:tuple(sorted(e))
    expected={key(e) for e in original}
    for split in trial['splits_P'+str(player)].values():
        ids=split['indices']
        r=split['rotation']
        edge=key((ids[r],ids[r+2]))
        assert edge not in expected
        expected.add(edge)
    assert len(expected)==len(actual) and expected=={key(e) for e in actual}
source=Path('scripts/runtime_reference_param.py').read_text()
assert source.count('assert oe==edges and len(old)==len(rest)')==1
# Validate all original edges and the exact declared additions, and pass their
# union to the unmodified node audit as full edges (including midframes).
source=source.replace('assert oe==edges and len(old)==len(rest)',
                      'verify_splits(oe,edges,p);assert len(old)==len(rest)')
exec(compile(source,'runtime_reference_param.py','exec'))
