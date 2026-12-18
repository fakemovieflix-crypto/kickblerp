package main

import (
    "strings"
    "time"
    "unicode"
)

// The timestamp and CreateTemp suffix also protect Windows device names and repeats.
func clipPrefix(title string, now time.Time) string {
    var b strings.Builder
    space := false
    for _, r := range title {
        if !unicode.IsLetter(r) && !unicode.IsDigit(r) && !unicode.IsMark(r) && r!='-' && r!='_' {
            space = true
            continue
        }
        if b.Len() >= 96 { break }
        if space && b.Len()>0 { b.WriteByte(' ') }
        space=false
        b.WriteRune(r)
    }
    stamp:=now.Format("15-04-05")
    if b.Len()==0 {return stamp}
    return b.String()+" - "+stamp
}
