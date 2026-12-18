package main
import ("testing"; "time")
func TestClipPrefix(t *testing.T) {
    for input,want:=range map[string]string{
        "":"00-00-00", "My First Win":"My First Win - 00-00-00",
        "../../CON:*?":"CON - 00-00-00", "मेरा क्लिप":"मेरा क्लिप - 00-00-00",
        "🔥":"00-00-00", "One\\Two / Three":"One Two Three - 00-00-00",
    } {
        if got:=clipPrefix(input,time.Time{});got!=want {t.Fatalf("%q: got %q",input,got)}
    }
}
