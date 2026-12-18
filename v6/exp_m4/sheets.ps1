Add-Type -AssemblyName System.Drawing
foreach($clip in 4607,4626,4679){
 $canvas=[Drawing.Bitmap]::new(1000,2440)
 $g=[Drawing.Graphics]::FromImage($canvas)
 $g.Clear([Drawing.Color]::Black)
 $font=[Drawing.Font]::new('Arial',16)
 $g.DrawString("j10    $clip",$font,[Drawing.Brushes]::White,10,5)
 $g.DrawString("m4    rejected",$font,[Drawing.Brushes]::White,510,5)
 $y=40
 foreach($view in 'both','P1','P2','head','hand','foot'){
  $x=0
  foreach($tag in 'j10','m4'){
   $prefix=if($clip -eq 4626 -and $view -eq 'hand' -and (Test-Path "$PSScriptRoot\detail-$tag-$clip-$view.png")){'detail'}else{'correct'}
   $im=[Drawing.Image]::FromFile("$PSScriptRoot\$prefix-$tag-$clip-$view.png")
   $g.DrawImageUnscaled($im,$x,$y)
   $im.Dispose()
   $x+=500
  }
  $y+=400
 }
 $canvas.Save("$PSScriptRoot\verified-$clip.png")
 $canvas.GetThumbnailImage(350,854,$null,[IntPtr]::Zero).Save("$PSScriptRoot\preview-$clip.png")
 $font.Dispose();$g.Dispose();$canvas.Dispose()
}
