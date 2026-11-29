cask "whisper" do
  version "0.3.6"
  sha256 "dd7fc8716033539cd38ad4fd9a61267c7601b09d9d0388bfc499a15bd3afcae0"

  # Versioned asset, never `latest`: the checksum must keep matching the file
  # long after a newer release exists.
  url "https://github.com/Zombiegamer3434/markdownapp/releases/download/v0.3.6/Whisper.dmg"
  name "Whisper"
  desc "Lightweight, Typora-like markdown editor with a smooth cursor"
  homepage "https://github.com/Zombiegamer3434/markdownapp"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :big_sur

  app "Whisper.app"

  zap trash: [
    "~/Library/Application Support/com.markdownapp.whisper",
    "~/Library/Caches/com.markdownapp.whisper",
    "~/Library/Preferences/com.markdownapp.whisper.plist",
    "~/Library/WebKit/com.markdownapp.whisper",
  ]
end
