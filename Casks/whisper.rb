cask "whisper" do
  version "0.3.3"
  sha256 "10a1cf585ca2b35a46ddd293b45a2c64f483d3b044b886d502af0befb855578f"

  # Versioned asset, never `latest`: the checksum must keep matching the file
  # long after a newer release exists.
  url "https://github.com/Zombiegamer3434/markdownapp/releases/download/v0.3.3/Whisper.dmg"
  name "Whisper"
  desc "Lightweight, Typora-like markdown editor with a smooth cursor"
  homepage "https://github.com/Zombiegamer3434/markdownapp"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :big_sur"

  app "Whisper.app"

  zap trash: [
    "~/Library/Application Support/com.markdownapp.whisper",
    "~/Library/Caches/com.markdownapp.whisper",
    "~/Library/Preferences/com.markdownapp.whisper.plist",
    "~/Library/WebKit/com.markdownapp.whisper",
  ]
end
