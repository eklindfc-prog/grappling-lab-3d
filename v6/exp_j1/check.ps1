param([ValidatePattern('^j[0-9]+$')][string]$Tag='j1')
$ErrorActionPreference='Stop'
$x="$pwd\v6\exp_$Tag"
$b='C:\Program Files\Blender Foundation\Blender 5.3\blender.exe'
$blend="$x\$Tag.blend"
if (!(Test-Path $blend) -or (Test-Path "$x\glb") -or (Test-Path "$x\runtime-reference.json")) {throw "Need a fresh candidate"}
& scripts\run_v6_checks.ps1 -X $x -Blend $blend -Tag $Tag | Tee-Object "$x\checks.txt"
if ($LASTEXITCODE) {exit $LASTEXITCODE}
& $b -b --factory-startup --disable-autoexec --python-exit-code 1 $blend -P scripts/v6_diagnose_forearm_sliver.py -- --report "$x/sliver.json"
if ($LASTEXITCODE) {exit $LASTEXITCODE}
& $b -b --factory-startup --disable-autoexec --python-exit-code 1 $blend -P scripts/v6_contact_morphs.py -- --measure --report "$x/contact.json"
exit $LASTEXITCODE
