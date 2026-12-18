package main

import (
 "bytes"
 "context"
 "crypto/rand"
 "encoding/hex"
 "encoding/json"
 "errors"
 "fmt"
 "io"
 "math"
 "mime/multipart"
 "net/http"
 "net/textproto"
 "net/url"
 "os"
 "os/exec"
 "path/filepath"
 "regexp"
 "strconv"
 "strings"
 "time"
)

const maxVideo = 18 << 20
var webhookPattern = regexp.MustCompile(`^https://discord\.com/api/(v[0-9]+/)?webhooks/[0-9]+/[a-zA-Z0-9_-]+$`)
var driveID = regexp.MustCompile(`^[a-zA-Z0-9_-]{10,}$`)

func validLink(link string) bool {
 u,e:=url.Parse(link)
 if e!=nil || u.Scheme!="https" || u.Host!="drive.google.com" || u.User!=nil {return false}
 parts:=strings.Split(strings.Trim(u.Path,"/"),"/")
 return (u.Path=="/open" && driveID.MatchString(u.Query().Get("id"))) ||
    (len(parts)>=3 && parts[0]=="file" && parts[1]=="d" && driveID.MatchString(parts[2]))
}

func tool(name string) (string,error) {
 exe,err:=os.Executable()
 if err==nil {
   candidate:=filepath.Join(filepath.Dir(exe),name+".exe")
   if info,e:=os.Stat(candidate);e==nil && info.Mode().IsRegular(){return candidate,nil}
 }
 return exec.LookPath(name)
}
func command(ctx context.Context,name string,args ...string)(string,error){
 p,e:=tool(name)
 if e!=nil{return "",fmt.Errorf("Missing %s. Put it beside the agent or on PATH",name)}
 out,e:=exec.CommandContext(ctx,p,args...).Output()
 if e!=nil{return "",fmt.Errorf("%s %s failed. Check setup, storage and connection",name,args[0])}
 return strings.TrimSpace(string(out)),nil
}
func checkTools()error{
 for _,name:=range []string{"ffmpeg","ffprobe","rclone"}{
  if _,e:=tool(name);e!=nil{return fmt.Errorf("Missing %s.exe beside the agent or on PATH",name)}
 }
 ctx,cancel:=context.WithTimeout(context.Background(),30*time.Second);defer cancel()
 remotes,e:=command(ctx,"rclone","listremotes","--long")
 if e!=nil{return e}
 if !regexp.MustCompile(`(?m)^[ \t]*kickblerp:?[ \t]+drive(?:\s|$)`).MatchString(remotes){return errors.New("Configure the kickblerp Google Drive remote first")}
 return nil
}
func encodePreview(ctx context.Context,src,dst string)error{
 duration,e:=command(ctx,"ffprobe","-v","error","-protocol_whitelist","file,pipe","-show_entries","format=duration","-of","csv=p=0",src)
 if e!=nil{return e}
 seconds,e:=strconv.ParseFloat(duration,64)
 if e!=nil || seconds<=0 || seconds>300 || math.IsNaN(seconds){return errors.New("Expected a replay up to five minutes")}
 for _,budget:=range []float64{16,12}{
  kb:=int(math.Min(4500,budget*8388.608/seconds-112))
  rate:=strconv.Itoa(kb)+"k"
  _,e=command(ctx,"ffmpeg","-nostdin","-loglevel","error","-y","-protocol_whitelist","file,pipe","-i",src,
    "-map","0:v:0","-map","0:a:0?","-map_metadata","-1","-map_chapters","-1",
    "-vf","fps=30,scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
    "-c:v","libx264","-preset","veryfast","-threads","2","-pix_fmt","yuv420p","-b:v",rate,"-maxrate",rate,"-bufsize",rate,
    "-c:a","aac","-ac","2","-b:a","96k","-movflags","+faststart",dst)
  if e!=nil{return e}
  if info,e:=os.Stat(dst);e==nil && info.Size()>0 && info.Size()<=maxVideo{return nil}
 }
 return errors.New("Video exceeds attachment limit. Original retained")
}

func postVideo(client *http.Client,hook,link,title,file string)error{
 if !webhookPattern.MatchString(hook)||!validLink(link){return errors.New("Invalid Discord webhook or Drive file link")}
 f,e:=os.Open(file);if e!=nil{return e};defer f.Close()
 stat,e:=f.Stat();if e!=nil || stat.Size()<=0 || stat.Size()>maxVideo{return errors.New("Invalid MP4 size")}
 var body bytes.Buffer
 w:=multipart.NewWriter(&body)
 payload,_:=json.Marshal(map[string]any{"content":"🎬 **"+title+"**\nWatch or share: <"+link+">","allowed_mentions":map[string]any{"parse":[]string{}}})
 if e=w.WriteField("payload_json",string(payload));e!=nil{return e}
 part,e:=w.CreatePart(textproto.MIMEHeader{"Content-Disposition":{`form-data; name="files[0]"; filename="KickBlerp.mp4"`},"Content-Type":{"video/mp4"}})
 if e!=nil{return e}
 n,e:=io.Copy(part,f);if e!=nil||n!=stat.Size(){return errors.New("Incomplete attachment")}
 if e=w.Close();e!=nil{return e}
 for attempt:=0;attempt<3;attempt++{
   req,_:=http.NewRequest("POST",hook+"?wait=true",bytes.NewReader(body.Bytes()))
   req.Header.Set("Content-Type",w.FormDataContentType())
   res,e:=client.Do(req)
   if e!=nil{return errors.New("Discord connection failed. Check channel before retrying")}
   var result struct{ID string;Attachments []struct{ID string};Retry float64 `json:"retry_after"`}
   json.NewDecoder(io.LimitReader(res.Body,65536)).Decode(&result)
   res.Body.Close()
   if res.StatusCode==429 && result.Retry>0 && result.Retry<=60{
     time.Sleep(time.Duration(result.Retry*1000+250)*time.Millisecond);continue
   }
   if res.StatusCode!=200 || result.ID=="" || len(result.Attachments)==0{return fmt.Errorf("Discord attachment unconfirmed (HTTP %d)",res.StatusCode)}
   return nil
 }
 return errors.New("Discord rate limited the upload")
}

func publishClip(hook,src,title,pc string) error {
 ctx,cancel:=context.WithTimeout(context.Background(),12*time.Minute);defer cancel()
 dir,e:=os.MkdirTemp("","KickBlerp-");if e!=nil{return e}
 defer os.Remove(dir)
 video:=filepath.Join(dir,"clip.mp4")
 defer os.Remove(video)
 if e=encodePreview(ctx,src,video);e!=nil{return e}
 var nonce [8]byte
 if _,e=rand.Read(nonce[:]);e!=nil{return e}
 stamp:=time.Now()
 label:=clipPrefix(title,stamp)
 remote:="kickblerp:KickBlerp-Public-"+pc+"/"+stamp.Format("2006-01-02")+"/"+label+"-"+hex.EncodeToString(nonce[:])+".mp4"
 if _,e=command(ctx,"rclone","copyto",video,remote,"--immutable","--checksum");e!=nil{return e}
 link,e:=command(ctx,"rclone","link",remote)
 if e!=nil || !validLink(link){return errors.New("Google Drive file sharing failed. Check your sharing policy")}
 client:=&http.Client{Timeout:3*time.Minute,CheckRedirect:func(*http.Request,[]*http.Request)error{return http.ErrUseLastResponse}}
 if e=postVideo(client,hook,link,label,video);e!=nil{return fmt.Errorf("Drive copy is public. %w",e)}
 return nil
}
