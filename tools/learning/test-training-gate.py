"""An approved synthetic review must never be accepted for physical training."""
import json, subprocess, sys, tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as directory:
    data=Path(directory)/'export.json'
    for row in [dict(source_mode='synthetic_fixture',label_source='site_operator_review',training_approved=True,reference='fixture reference',hardware_revision='simulation-v1',label='normal'),
                dict(source_mode='gateway_live',label_source='simulation_ground_truth',training_approved=True,reference='fixture reference',hardware_revision='fake-revision',label='normal')]:
        data.write_text(json.dumps({'rows':[row]}))
        result=subprocess.run([sys.executable,'tools/learning/train.py','--data',str(data),'--output',directory,'--scope','physical'],capture_output=True,text=True)
        assert result.returncode!=0 and 'No eligible reviewed physical data' in result.stderr,(result.stdout,result.stderr)
print('Physical training gate passed for approved synthetic and mislabeled generated data.')
