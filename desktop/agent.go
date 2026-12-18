package main
import (
 "bufio"
 "bytes"
 "crypto/sha256"
 "context"
 "encoding/base64"
 "encoding/json"
 "errors"
 "fmt"
 "io"
 "net/http"
 "os"
 "path/filepath"
 "strings"
 "time"
 "unsafe"
 "github.com/gorilla/websocket"
 "golang.org/x/sys/windows"
 "golang.org/x/term"
)
var slot string
const site="https://kickblerp.onrender.com/api/clips/"
type config struct { Token, Password, Folder, Channel, Discord string }
var cfg config
var client=&http.Client{Timeout:35*time.Second,CheckRedirect:func(*http.Request,[]*http.Request)error{return http.ErrUseLastResponse}}
func protect(b []byte, encrypt bool) ([]byte,error) {
 in:=windows.DataBlob{Size:uint32(len(b)),Data:&b[0]}
 var out windows.DataBlob
 var err error
 if encrypt {err=windows.CryptProtectData(&in,nil,nil,0,nil,1,&out)} else {err=windows.CryptUnprotectData(&in,nil,nil,0,nil,1,&out)}
 if err!=nil{return nil,err}
 defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
 return append([]byte{},unsafe.Slice(out.Data,out.Size)...),nil
}
func api(action,key string, job ...string)(map[string]string,error){
 req,_:=http.NewRequest("POST",site+action+"/"+slot,nil)
 if len(job)==1 {req.Header.Set("X-Clip-Job",job[0])}
 req.Header.Set("Authorization","Bearer "+key)
 res,err:=client.Do(req)
 if err!=nil{return nil,err}
 defer res.Body.Close()
 if res.StatusCode!=200{return nil,fmt.Errorf("KickBlerp %d - check pairing or reconnect",res.StatusCode)}
 var data map[string]string
 err=json.NewDecoder(res.Body).Decode(&data)
 return data,err
}
func hash(s string)string{b:=sha256.Sum256([]byte(s));return base64.StdEncoding.EncodeToString(b[:])}
type obj=map[string]any
func call(c *websocket.Conn, method string) (obj,error){
 err:=c.WriteJSON(obj{"op":6,"d":obj{"requestType":method,"requestId":method}})
 if err!=nil{return nil,err}
 for {
 var msg struct{Op int; D struct{RequestId string; RequestStatus struct{Result bool};ResponseData obj;EventType string;EventData obj}}
 if err=c.ReadJSON(&msg);err!=nil{return nil,err}
 if method=="SaveReplayBuffer" && msg.Op==5 && msg.D.EventType=="ReplayBufferSaved"{return msg.D.EventData,nil}
 if msg.Op==7 && msg.D.RequestId==method{
 if !msg.D.RequestStatus.Result{return nil,errors.New("OBS rejected "+method)}
 if method!="SaveReplayBuffer"{return msg.D.ResponseData,nil}
 }
 }
}
func obs(save bool)(string,error){
 d:=websocket.Dialer{HandshakeTimeout:3*time.Second}
 c,_,err:=d.Dial("ws://127.0.0.1:4455",nil)
 if err!=nil{return "",errors.New("Open OBS and enable WebSocket on 4455")}
 defer c.Close()
 c.SetReadLimit(1048576)
 c.SetReadDeadline(time.Now().Add(20*time.Second))
 var hello struct{D struct{Authentication struct{Salt,Challenge string}}}
 if err=c.ReadJSON(&hello);err!=nil{return "",err}
 a:=hello.D.Authentication
 id:=obj{"rpcVersion":1,"eventSubscriptions":64}
 if a.Salt!=""{id["authentication"]=hash(hash(cfg.Password+a.Salt)+a.Challenge)}
 if err=c.WriteJSON(obj{"op":1,"d":id});err!=nil{return "",err}
 var ack struct{Op int}
 if c.ReadJSON(&ack)!=nil||ack.Op!=2{return "",errors.New("OBS authentication failed")}
 status,err:=call(c,"GetReplayBufferStatus")
 if err!=nil{return "",err}
 if status["outputActive"]!=true{return "",errors.New("Start Replay Buffer first (set 60 seconds)")}
 if !save{return "",nil}
 status,err=call(c,"GetStreamStatus")
 if err!=nil{return "",err}
 if status["outputActive"]!=true{return "",errors.New("Stream offline - ignored")}
 data,err:=call(c,"SaveReplayBuffer")
 if err!=nil{return "",err}
 path,_:=data["savedReplayPath"].(string)
 if !filepath.IsAbs(path)||strings.HasPrefix(path,"\\\\"){return "",errors.New("Expected local replay file")}
 return path,nil
}
func copyClip(path,title string, copied *string) error{
 ext:=strings.ToLower(filepath.Ext(path))
 switch ext{case ".mp4",".mkv",".mov",".flv",".ts",".webm":default:return errors.New("Unexpected video format")}
 src,err:=os.Open(path);if err!=nil{return err};defer src.Close()
 info,err:=src.Stat();if err!=nil||!info.Mode().IsRegular()||info.Size()==0{return errors.New("Replay unavailable")}
 now:=time.Now()
 dir:=filepath.Join(cfg.Folder,"KickBlerp-"+slot,now.Format("2006-01-02"))
 if err=os.MkdirAll(dir,0700);err!=nil{return err}
 dst,err:=os.CreateTemp(dir,clipPrefix(title,now)+"-*.partial");if err!=nil{return err}
 name:=dst.Name()
 defer os.Remove(name)
 n,err:=io.Copy(dst,src);closed:=dst.Close()
 if err!=nil||closed!=nil||n!=info.Size(){return errors.New("Copy failed - original retained")}
 *copied=strings.TrimSuffix(name,".partial")+ext
 return os.Rename(name,*copied)
}
func run()error{
 fmt.Println("KickBlerp PC",slot," | Close window to stop. Pair again with --reset")
 mutex,err:=windows.CreateMutex(nil,false,windows.StringToUTF16Ptr("Local\\KickBlerpOBSAgent"))
 if err!=nil{return errors.New("An agent is already running")}
 defer windows.CloseHandle(mutex)
 dir:=filepath.Join(os.Getenv("LOCALAPPDATA"),"KickBlerp",slot)
 if err=os.MkdirAll(dir,0700);err!=nil{return err}
 file:=filepath.Join(dir,"agent.dat")
 b,err:=os.ReadFile(file)
 if os.IsNotExist(err) && len(os.Args)>1 && strings.HasPrefix(os.Args[1],"--discord"){return errors.New("Pair this agent before configuring Discord")}
 if len(os.Args)>1&&os.Args[1]=="--reset"||os.IsNotExist(err){
 fmt.Print("Private clip folder (Enter for Videos/KickBlerp Clips, or paste a Drive sync folder): ")
 line,_:=bufio.NewReader(os.Stdin).ReadString('\n')
 cfg.Folder=strings.Trim(strings.TrimSpace(line),"\"")
 if cfg.Folder==""{
   home,e:=os.UserHomeDir();if e!=nil{return e}
   cfg.Folder=filepath.Join(home,"Videos","KickBlerp Clips")
   if e=os.MkdirAll(cfg.Folder,0700);e!=nil{return e}
 }
 if st,e:=os.Stat(cfg.Folder);e!=nil||!st.IsDir()||!filepath.IsAbs(cfg.Folder){return errors.New("Invalid folder")}
 fmt.Print("OBS WebSocket password (hidden): ")
 pw,e:=term.ReadPassword(int(os.Stdin.Fd()));fmt.Println();if e!=nil{return e};cfg.Password=string(pw)
 if _,e=obs(false);e!=nil{return e}
 fmt.Print("Dashboard pairing code for PC "+slot+" (hidden): ")
 code,e:=term.ReadPassword(int(os.Stdin.Fd()));fmt.Println();if e!=nil{return e}
 data,e:=api("pair",string(bytes.TrimSpace(code)));if e!=nil{return e}
 cfg.Token=data["token"];cfg.Channel=data["channel"]
 if cfg.Token==""{return errors.New("Invalid pairing")}
 raw,_:=json.Marshal(cfg)
 encoded,e:=protect(raw,true);if e!=nil{return e}
 if e=os.WriteFile(file,encoded,0600);e!=nil{return e}
 }else{
 if err!=nil||len(b)==0{return errors.New("Cannot read settings")}
 raw,e:=protect(b,false);if e!=nil||json.Unmarshal(raw,&cfg)!=nil{return errors.New("Use --reset to pair again")}
 }
 setupSharing:=false
 if len(os.Args)>1 && os.Args[1]=="--setup" && cfg.Discord=="" {
   fmt.Print("Post new clips to Discord with public Google Drive links? [y/N] ")
   answer,_:=bufio.NewReader(os.Stdin).ReadString('\n')
   if strings.EqualFold(strings.TrimSpace(answer),"y"){
     ctx,cancel:=context.WithTimeout(context.Background(),5*time.Minute)
     defer cancel()
     remotes,e:=command(ctx,"rclone","listremotes")
     if e!=nil{return e}
     exists:=false
     for _,remote:=range strings.Fields(remotes){if remote=="kickblerp:"{exists=true}}
     if !exists{
       fmt.Println("Allow access in your browser to set up Google Drive for new clips.")
       if _,e=command(ctx,"rclone","config","create","kickblerp","drive","scope","drive.file");e!=nil{return errors.New("Google setup failed. Retry START HERE or run rclone config manually")}
     }else{fmt.Println("Using your existing kickblerp Google Drive remote.")}
     setupSharing=true
   }
 }
 if setupSharing || (len(os.Args)>1 && (os.Args[1]=="--discord" || os.Args[1]=="--discord-off")){
   cfg.Discord=""
   if setupSharing || os.Args[1]=="--discord" {
     if err=checkTools();err!=nil{return err}
     fmt.Println("New !clip videos for",cfg.Channel,"will be public to anyone with the link and posted to Discord. No past clips will be shared.")
     fmt.Print("Paste Discord webhook to enable sharing (hidden, Enter to cancel): ")
     secret,e:=term.ReadPassword(int(os.Stdin.Fd()))
     if e!=nil{return errors.New("Could not read webhook")}
     if len(secret)==0{return nil}
     cfg.Discord=strings.TrimSpace(string(secret))
     if !webhookPattern.MatchString(cfg.Discord){return errors.New("Use a discord.com channel webhook URL. Settings unchanged")}
   }
   raw,e:=json.Marshal(cfg);if e!=nil{return e}
   enc,e:=protect(raw,true);if e!=nil{return e}
   tmp,e:=os.CreateTemp(dir,"discord-*.tmp");if e!=nil{return e}
   defer os.Remove(tmp.Name())
   _,e=tmp.Write(enc);closed:=tmp.Close()
   if e!=nil||closed!=nil{return errors.New("Could not write settings")}
   if e=os.Rename(tmp.Name(),file);e!=nil{return e}
 }
 type publishJob struct{file,title string}
 queue:=make(chan publishJob,8)
 if cfg.Discord!=""{
   if e:=checkTools();e!=nil{cfg.Discord="";fmt.Println("Sharing unavailable:",e)}else{
     fmt.Println("Public Drive and Discord sharing ON. Keep the agent open until uploads finish.")
     go func(){
       for item:=range queue{
         if e:=publishClip(cfg.Discord,item.file,item.title,slot);e!=nil{fmt.Println("Sharing failed:",e)}else{fmt.Println("Public Drive link and MP4 delivered to Discord.")}
       }
     }()
   }
 }else{fmt.Println("Discord sharing off. Use --discord to enable.")}
 fmt.Println("Channel:",cfg.Channel,"| Sync folder:",cfg.Folder)
 fmt.Println("Keep OBS Replay Buffer at 60s. Stream must be live. Original files retained.")
 var last time.Time
 connected:=false
 for {
 data,e:=api("listen",cfg.Token)
 if e!=nil && strings.Contains(e.Error(),"KickBlerp 403") || data["event"]=="revoked" {return errors.New("Pairing expired or revoked. Run with --reset to pair again.")}
 if e!=nil{fmt.Println(e);connected=false;time.Sleep(8*time.Second);continue}
 if !connected {fmt.Println("Connected. Waiting for !clip");connected=true}
 if data["event"]!="clip"||time.Since(last)<60*time.Second{continue}
 path,e:=obs(true)
 if e!=nil{fmt.Println(e);continue}
 last=time.Now()
 fmt.Println("Replay saved:",path)
 go func(p,title,job string){
   var copied string
   if err:=copyClip(p,title,&copied);err!=nil{fmt.Println(err);return}
   fmt.Println("Private copy saved:",copied)
   if cfg.Discord!="" {
     select{case queue<-publishJob{copied,title}:fmt.Println("Queued public video. Keep agent open until delivered.")
     default:fmt.Println("Sharing queue full. Original retained.")}
   }
   if job=="" {return}
   result,err:=api("saved",cfg.Token,job)
   if err!=nil {fmt.Println("Clip saved. Chat confirmation unavailable:",err);return}
   if result["chat"]!="sent" {fmt.Println("Clip saved. Kick bot delivery failed:",result["chat"]);return}
   fmt.Println("Kick chat confirmed.")
 }(path,data["title"],data["job"])
 }
}
func main(){if e:=run();e!=nil{fmt.Println(e,"\nPress Enter to exit");fmt.Scanln()}}
