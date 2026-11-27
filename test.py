import os, random, shutil, subprocess, sys

video = sys.argv[1]
shutil.rmtree("truth", ignore_errors=True)
os.makedirs("truth")
subprocess.run(["ffmpeg", "-y", "-i", video, "-vf", "fps=10,scale=320:-1", "truth/%04d.png"], check=True)

frames = sorted(os.listdir("truth"))
shutil.rmtree("shuffled", ignore_errors=True)
os.makedirs("shuffled")
true_pos, used = {}, set()
for i, f in enumerate(frames):
    while True:
        name = "%08x" % random.getrandbits(32)
        if name not in used:
            break
    used.add(name)
    shutil.copy(f"truth/{f}", f"shuffled/{name}.png")
    true_pos[name + ".png"] = i

out = subprocess.run(["node", "order.js", "shuffled"], capture_output=True, text=True, check=True).stdout.split()
idx = [true_pos[n] for n in out]
adj = sum(abs(a - b) == 1 for a, b in zip(idx, idx[1:]))
fwd = sum(b - a == 1 for a, b in zip(idx, idx[1:]))
print(f"frames: {len(idx)}, neighbours correct: {adj}/{len(idx)-1}")
print("direction:", "forward" if fwd > len(idx) / 2 else "REVERSED")
