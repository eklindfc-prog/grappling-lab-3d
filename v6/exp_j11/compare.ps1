param([string]$tag)
Add-Type -AssemblyName System.Drawing
$dir="$pwd\v6\exp_$tag"
foreach($l in 4626,4607){
  $bmp=[System.Drawing.Bitmap]::new(1200,1440)
  $g=[System.Drawing.Graphics]::FromImage($bmp)
  $font=[System.Drawing.Font]::new('Arial',15)
  $row=0
  foreach($view in 'both','P1','P2'){
    $col=0
    foreach($t in 'j10',$tag){
      $im=[System.Drawing.Image]::FromFile("$dir\correct-$t-$l-$view.png")
      $g.DrawImage($im,($col*600),($row*480),600,480)
      $im.Dispose()
      $frame=if($l -eq 4626){19}else{3}
      $g.FillRectangle([System.Drawing.Brushes]::Black,($col*600),($row*480),238,30)
      $g.DrawString("$t   $l f$frame   $view",$font,[System.Drawing.Brushes]::White,($col*600+8),($row*480+3))
      $col++
    }
    $row++
  }
  $bmp.Save("$dir\verified-$l.png")
  $bmp.Clone([System.Drawing.Rectangle]::new(0,480,1200,480),$bmp.PixelFormat).Save("$dir\close-$l.png")
  $font.Dispose();$g.Dispose();$bmp.Dispose()
}
