# Dev-channel cask, owned by .github/workflows/dev-build.yml.
#
# Every successful dev build rewrites version, url and sha256 below (through
# scripts/write-dev-cask.mjs) and commits the result to main. Do not edit those
# three lines by hand; the values are placeholders until the first build.
#
# The app is the same bundle identifier as the stable cask, so both cannot be
# installed at once: see `conflicts_with` and the README's dev-channel section.
cask "whisper-dev" do
  version "0.3.6-dev.1"
  sha256 "2e2290f9d66bcbfe72034f1af1eaa727f75830353c65e2069930b0a37980a211"

  url "https://github.com/Zombiegamer3434/markdownapp/releases/download/dev-1/Whisper-dev.dmg"
  name "Whisper"
  desc "Lightweight, Typora-like markdown editor with a smooth cursor (dev build)"
  homepage "https://github.com/Zombiegamer3434/markdownapp"

  livecheck do
    skip "Dev builds are published by hand from the dev-build workflow"
  end

  # Same identifier, same /Applications/Whisper.app: installing both would
  # overwrite one with the other and they would share preferences.
  conflicts_with cask: "whisper"

  depends_on macos: :big_sur

  app "Whisper.app"

  zap trash: [
    "~/Library/Application Support/com.markdownapp.whisper",
    "~/Library/Caches/com.markdownapp.whisper",
    "~/Library/Preferences/com.markdownapp.whisper.plist",
    "~/Library/WebKit/com.markdownapp.whisper",
  ]
end
