// Build the portable Windows kits on the build host. Never include local user files.
package main

import (
 "archive/zip"
 "compress/flate"
 "crypto/sha256"
 "fmt"
 "io"
 "net/http"
 "os"
 "path"
 "path/filepath"
 "regexp"
 "runtime"
 "strings"
 "time"
)

var client=&http.Client{Timeout:150*time.Second,CheckRedirect:func(r *http.Request, via []*http.Request)error{
 if len(via)>8 || r.URL.Scheme!="https" {return fmt.Errorf("invalid redirect")}
 return nil
}}
func get(url string,w io.Writer,limit int64)error{
 res,e:=client.Get(url);if e!=nil{return e}
 defer res.Body.Close()
 if res.StatusCode!=200{return fmt.Errorf("%s HTTP %d",url,res.StatusCode)}
 n,e:=io.Copy(w,io.LimitReader(res.Body,limit+1))
 if e!=nil || n==0 || n>limit{return fmt.Errorf("invalid download size for %s",url)}
 return nil
}
func small(url string)(string,error){
 var out strings.Builder
 err:=get(url,&out,2<<20)
 return strings.TrimSpace(out.String()),err
}
func archive(dest,url,expected string,required []string)error{
 f,e:=os.CreateTemp(dest,"download-*.zip");if e!=nil{return e}
 defer os.Remove(f.Name())
 h:=sha256.New()
 err:=get(url,io.MultiWriter(f,h),230<<20)
 closed:=f.Close()
 if err!=nil{return err}
 if closed!=nil||!strings.EqualFold(fmt.Sprintf("%x",h.Sum(nil)),expected){return fmt.Errorf("SHA256 mismatch for %s",url)}
 z,e:=zip.OpenReader(f.Name());if e!=nil{return e};defer z.Close()
 for _,name:=range required{
  found:=false
  for _,item:=range z.File{
   if !strings.EqualFold(path.Base(item.Name),name){continue}
   if found||item.UncompressedSize64>260<<20{return fmt.Errorf("invalid entry %s",name)}
   src,e:=item.Open();if e!=nil{return e}
   out,e:=os.Create(filepath.Join(dest,name));if e!=nil{src.Close();return e}
   _,err:=io.Copy(out,src);src.Close();closeErr:=out.Close()
   if err!=nil||closeErr!=nil{return fmt.Errorf("extract %s failed",name)}
   found=true
  }
  if !found{return fmt.Errorf("missing %s",name)}
 }
 return nil
}
func dependencies(dir string)error{
 const ff="ffmpeg-9.1-essentials_build.zip"
 const fh="b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd"
 const rc="rclone-v1.76.1-windows-amd64.zip"
 const rh="dd427474e0cdb8bf1461c742340c893f153ec7bede92e5c1c80659248ec1dfa8"
 for _,base:=range []string{"https://github.com/GyanD/codexffmpeg/releases/download/9.1/","https://www.gyan.dev/ffmpeg/builds/packages/"}{
  if err:=archive(dir,base+ff,fh,[]string{"ffmpeg.exe","ffprobe.exe","LICENSE","README.txt"});err!=nil{fmt.Println("FFmpeg mirror:",err);continue}
  for _,origin:=range []string{"https://downloads.rclone.org/v1.76.1/","https://github.com/rclone/rclone/releases/download/v1.76.1/"}{
   if err:=archive(dir,origin+rc,rh,[]string{"rclone.exe"});err!=nil{fmt.Println("rclone mirror:",err);continue}
   return os.WriteFile(filepath.Join(dir,"versions.txt"),[]byte("rclone v1.76.1 "+rh+"\nhttps://github.com/rclone/rclone/tree/v1.76.1\nFFmpeg Essentials 9.1 "+fh+"\nhttps://github.com/GyanD/codexffmpeg/releases/tag/9.1\nhttps://github.com/FFmpeg/FFmpeg/tree/n9.1\n"),0600)
  }
  break
 }
 return upstream(dir)
}
func upstream(dir string)error{
 const ff="https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
 digest,e:=small(ff+".sha256");if e!=nil{return e}
 hash:=regexp.MustCompile("(?i)[a-f0-9]{64}").FindString(digest)
 if hash==""{return fmt.Errorf("missing FFmpeg checksum")}
 fmt.Println("Checking FFmpeg and FFprobe")
 if e=archive(dir,ff,hash,[]string{"ffmpeg.exe","ffprobe.exe","LICENSE","README.txt"});e!=nil{return e}
 const site="https://downloads.rclone.org/"
 ver,e:=small(site+"version.txt");if e!=nil{return e}
 v:=regexp.MustCompile(`v[0-9]+\.[0-9]+\.[0-9]+`).FindString(ver)
 if v=="" {return fmt.Errorf("invalid rclone version")}
 file:="rclone-"+v+"-windows-amd64.zip"
 list,e:=small(site+v+"/SHA256SUMS");if e!=nil{return e}
 for _,line:=range strings.Split(list,"\n"){
  a:=strings.Fields(line)
  if len(a)==2 && strings.TrimPrefix(a[1],"*")==file{
   fmt.Println("Checking rclone",v)
   if e=archive(dir,site+v+"/"+file,a[0],[]string{"rclone.exe"});e!=nil{return e}
   return os.WriteFile(filepath.Join(dir,"versions.txt"),[]byte("rclone "+v+" "+a[0]+"\nhttps://github.com/rclone/rclone/tree/"+v+"\nFFmpeg Essentials SHA256 "+hash+"\nhttps://www.gyan.dev/ffmpeg/builds/\n"),0600)
  }
 }
 return fmt.Errorf("missing rclone checksum")
}
func add(z *zip.Writer,name string,src io.Reader)error{
 w,e:=z.CreateHeader(&zip.FileHeader{Name:name,Method:zip.Deflate});if e!=nil{return e}
 _,e=io.Copy(w,src);return e
}
func must(err error){if err!=nil{panic(err)}}
func build(slot,tools string,full bool){
 base:="KickBlerp-PC-"+slot
 agent:="KickBlerp-Agent-"+slot+".exe"
 f,e:=os.Create(base+".zip");must(e)
 z:=zip.NewWriter(f)
 z.RegisterCompressor(zip.Deflate,func(w io.Writer)(io.WriteCloser,error){return flate.NewWriter(w,flate.BestSpeed)})
 names:=map[string]string{agent:agent}
 if full {
  for _,doc:=range []string{"LICENSE","README.txt","versions.txt"}{
   b,e:=os.ReadFile(filepath.Join(tools,doc));must(e)
   must(add(z,base+"/Notices/"+doc,strings.NewReader(string(b))))
  }
  for _,name:=range binaries{names[name]=filepath.Join(tools,name)}
 }else{names["Get-Tools.exe"]="Get-Tools.exe"}
 for name,source:=range names{
  src,e:=os.Open(source);must(e)
  var sig [2]byte
  _,e=io.ReadFull(src,sig[:]);must(e)
  if string(sig[:])!="MZ"{panic("Invalid Windows binary "+source)}
  _,e=src.Seek(0,0);must(e)
  must(add(z,base+"/"+name,src));must(src.Close())
 }
 for _,name:=range []string{"portable.lua","START HERE.cmd","Read Me.txt","Sharing Off.cmd"}{
  data,e:=os.ReadFile("kit/"+name);must(e)
  if name=="portable.lua"{name="KickBlerp-Autostart.lua"}
  content:=strings.ReplaceAll(strings.ReplaceAll(string(data),"SLOT",slot),"\n","\r\n")
  must(add(z,base+"/"+name,strings.NewReader(content)))
 }
 must(z.Close());must(f.Close())
 q,e:=zip.OpenReader(base+".zip");must(e);defer q.Close()
 extra:=0;if full{extra=3};if len(q.File)!=len(names)+4+extra{panic("incomplete kit")}
 for _,entry:=range q.File{r,e:=entry.Open();must(e);_,e=io.Copy(io.Discard,r);must(e);must(r.Close())}
 fmt.Println("Verified ZIP",base,"entries",len(q.File),"bundled tools",full)
}
var binaries=[]string{"ffmpeg.exe","ffprobe.exe","rclone.exe"}
func main(){
 dir,e:=os.MkdirTemp("","kb-tools-");must(e);defer os.RemoveAll(dir)
 if runtime.GOOS=="windows"{
  complete:=true
  for _,name:=range binaries{if _,err:=os.Stat(name);err!=nil{complete=false}}
  if complete{return}
  if err:=dependencies(dir);err!=nil{fmt.Println("Setup stopped:",err);os.Exit(1)}
  for _,name:=range binaries{
   if _,err:=os.Stat(name);err==nil{continue}
   src,e:=os.Open(filepath.Join(dir,name));must(e)
   tmp,e:=os.CreateTemp(".","tool-*.tmp");must(e)
   _,e=io.Copy(tmp,src);must(e);must(tmp.Close());must(src.Close());must(os.Rename(tmp.Name(),name))
  }
  return
 }
 err:=dependencies(dir)
 if err!=nil{fmt.Println("Using verified first-run download:",err)}
 if e:=os.Remove("KickBlerp-PC-01.zip");e!=nil&&!os.IsNotExist(e){must(e)}
 build("02",dir,err==nil)
}
