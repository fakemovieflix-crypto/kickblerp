package main
import (
 "encoding/json"
 "io"
 "net/http"
 "os"
 "path/filepath"
 "strings"
 "testing"
)

type fakeTransport func(*http.Request)(*http.Response,error)
func (f fakeTransport)RoundTrip(r *http.Request)(*http.Response,error){return f(r)}

func TestDiscordUpload(t *testing.T){
 video:=filepath.Join(t.TempDir(),"test.mp4")
 if err:=os.WriteFile(video,[]byte("sample-video"),0600);err!=nil{t.Fatal(err)}
 const hook="https://discord.com/api/webhooks/123/ExampleToken"
 const link="https://drive.google.com/open?id=abcdefghijklmn"
 calls:=0
 c:=&http.Client{Transport:fakeTransport(func(r *http.Request)(*http.Response,error){
   calls++
   if r.URL.String()!=hook+"?wait=true" || r.Method!="POST"{t.Fatal("wrong target")}
   if e:=r.ParseMultipartForm(1024);e!=nil{t.Fatal(e)}
   var msg struct{Content string; Allowed struct{Parse []string} `json:"allowed_mentions"`}
   if json.Unmarshal([]byte(r.FormValue("payload_json")),&msg)!=nil || !strings.Contains(msg.Content,link) || !strings.Contains(msg.Content,"First Win") || msg.Allowed.Parse==nil || len(msg.Allowed.Parse)!=0{t.Fatal("invalid payload")}
   f,h,e:=r.FormFile("files[0]");if e!=nil{t.Fatal(e)};defer f.Close()
   body,_:=io.ReadAll(f)
   if string(body)!="sample-video"||h.Header.Get("Content-Type")!="video/mp4" {t.Fatal("invalid attachment")}
   result:=`{"id":"42","attachments":[{"id":"abc"}]}`
   if calls>1{result=`{"id":"42"}`}
   return &http.Response{StatusCode:200,Body:io.NopCloser(strings.NewReader(result))},nil
 })}
 if !validLink("https://drive.google.com/file/d/abcdefghijklmnop/view?usp=sharing"){t.Fatal("file link rejected")}
 for _,bad:=range []string{"https://drive.google.com/drive/folders/abcdefghijklmnop","https://example.org/open?id=abcdefghijk"}{
  if postVideo(c,hook,bad,"First Win",video)==nil{t.Fatal("bad link accepted")}
 }
 if postVideo(c,hook+".invalid",link,"First Win",video)==nil||calls!=0{t.Fatal("invalid destination")}
 if e:=postVideo(c,hook,link,"First Win",video);e!=nil{t.Fatal(e)}
 if postVideo(c,hook,link,"First Win",video)==nil{t.Fatal("missing attachment accepted")}
}
