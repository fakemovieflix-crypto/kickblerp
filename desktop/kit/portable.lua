-- KickBlerp Agent SLOT auto-start and stop for Windows OBS Studio (LuaJIT).
local obs = obslua
local ffi = require("ffi")
local folder = script_path():gsub("/", "\\"):gsub("\\+$", "")
local name = "KickBlerp-Agent-SLOT.exe"
local path = folder .. "\\" .. name

-- Windows Tool Help snapshot. Use a private type to avoid clashing with other scripts.
ffi.cdef[[
typedef struct {
  unsigned long dwSize, cntUsage, th32ProcessID;
  uintptr_t th32DefaultHeapID;
  unsigned long th32ModuleID, cntThreads, th32ParentProcessID;
  long pcPriClassBase;
  unsigned long dwFlags;
  char szExeFile[260];
} KBSLOT_ProcessEntry;
void * __stdcall CreateToolhelp32Snapshot(unsigned long, unsigned long);
int __stdcall Process32First(void *, KBSLOT_ProcessEntry *);
int __stdcall Process32Next(void *, KBSLOT_ProcessEntry *);
int __stdcall CloseHandle(void *);
void * __stdcall OpenProcess(unsigned long, int, unsigned long);
int __stdcall QueryFullProcessImageNameA(void *, unsigned long, char *, unsigned long *);
int __stdcall TerminateProcess(void *, unsigned int);
intptr_t __stdcall ShellExecuteA(void *, const char *, const char *, const char *, const char *, int);
]]
local kernel = ffi.load("kernel32")
local shell = ffi.load("shell32")

-- Use the same handle for path verification and shutdown. Never stop a
-- different installation just because the executable name matches.
local function check_agent(pid, stop)
    local handle = kernel.OpenProcess(stop and 0x1001 or 0x1000, 0, pid)
    if handle == nil then return nil end
    local buf = ffi.new("char[32768]")
    local size = ffi.new("unsigned long[1]", 32768)
    local matches
    if kernel.QueryFullProcessImageNameA(handle, 0, buf, size) ~= 0 then
        matches = ffi.string(buf, size[0]):lower() == path:lower()
        if matches and stop then
            if kernel.TerminateProcess(handle, 0) == 0 then
                obs.script_log(obs.LOG_WARNING, "Windows could not stop " .. path)
            else
                obs.script_log(obs.LOG_INFO, "Stopped " .. name)
            end
        end
    end
    kernel.CloseHandle(handle)
    return matches
end

local function running(stop)
    local entry = ffi.new("KBSLOT_ProcessEntry[1]")
    entry[0].dwSize = ffi.sizeof(entry[0])
    local snapshot = kernel.CreateToolhelp32Snapshot(2, 0)
    if snapshot == ffi.cast("void *", -1) then return nil end
    local more = kernel.Process32First(snapshot, entry)
    if more == 0 then
        kernel.CloseHandle(snapshot)
        return nil
    end
    local found = false
    while more ~= 0 do
        if ffi.string(entry[0].szExeFile):lower() == name:lower() then
            local match = check_agent(entry[0].th32ProcessID, stop)
            if match ~= false then
                found = match
                break
            end
        end
        more = kernel.Process32Next(snapshot, entry)
    end
    kernel.CloseHandle(snapshot)
    return found
end

local function launch()
    obs.timer_remove(launch)
    local active = running()
    if active == nil then
        obs.script_log(obs.LOG_WARNING, "Could not check running programs. Skipping to avoid duplicate agents.")
    elseif active then
        obs.script_log(obs.LOG_INFO, name .. " is already running.")
    else
        -- SW_SHOWMINNOACTIVE launches minimized without taking focus from OBS.
        local result = tonumber(shell.ShellExecuteA(nil, "open", path, nil, folder, 7))
        if result <= 32 then
            obs.script_log(obs.LOG_ERROR, "Could not open " .. path .. " (Windows code " .. result .. ").")
        else
            obs.script_log(obs.LOG_INFO, "Started " .. name .. " minimized.")
        end
    end
end

function script_description()
    return "Starts KickBlerp Agent SLOT minimized three seconds after loading. Skips duplicate copies. Stops the agent at this exact path when OBS closes or this script is unloaded, even if it was already running.\n\n" .. path
end

function script_load(settings)
    obs.timer_add(launch, 3000)
end

function script_unload()
    obs.timer_remove(launch)
    if running(true) == nil then
        obs.script_log(obs.LOG_WARNING, "Unable to verify agent for shutdown.")
    end
end