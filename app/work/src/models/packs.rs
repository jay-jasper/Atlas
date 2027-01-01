//! 要下载的几包：运行库和模型。哪个版本、多大、SHA-256 都写死，地址换了内容也换不了。
//! 许可证都查过原文，允许商用，见 `docs/NOTICES.md`；换模型以前先查清楚，模型和代码的许可证是两回事。

/// 包里的一个文件。`path` 是它在对方那里的位置，存下来只留最后的名字。
pub struct File {
    pub path: &'static str,
    pub size: u64,
    pub sha: &'static str,
}
impl File {
    pub fn name(&self) -> &'static str {
        self.path.rsplit('/').next().unwrap_or(self.path)
    }
}
/// 去哪里拿。排在前面的先试，连不上、太慢就换下一个；哪一家给的都要对得上 SHA-256。
pub enum Source {
    /// 一个一个下：地址后面接上 `File::path`。
    Each(&'static str),
    /// 一整个压缩包，写着它自己多大、是什么。几家给的是同一份，换一家能接着下。
    Whole { url: &'static str, size: u64, sha: &'static str },
}
pub struct Pack {
    /// 文件夹的名字，带着版本：换了版本就是另一包，旧的会清掉。
    pub id: &'static str,
    pub version: &'static str,
    pub files: &'static [File],
    pub from: &'static [Source],
}
impl Pack {
    pub fn folder(&self) -> String {
        format!("{}-{}", self.id, self.version)
    }
    /// 要下多少。
    pub fn size(&self) -> u64 {
        match self.from.first() {
            Some(Source::Whole { size, .. }) => *size,
            _ => self.files.iter().map(|file| file.size).sum(),
        }
    }
}

const fn file(path: &'static str, size: u64, sha: &'static str) -> File {
    File { path, size, sha }
}

/// ONNX Runtime 1.32.0，MIT。用 PyPI 上微软自己发的那个包：只有 17 MB，国内几家镜像都有一模一样的。
macro_rules! runtime {
    ($path:literal, $size:literal, $sha:literal, $files:expr) => {
        Pack {
            id: "onnxruntime",
            version: "1.32.0",
            files: $files,
            from: &[
                Source::Whole { url: concat!("https://files.pythonhosted.org/packages/", $path), size: $size, sha: $sha },
                Source::Whole { url: concat!("https://pypi.tuna.tsinghua.edu.cn/packages/", $path), size: $size, sha: $sha },
                Source::Whole { url: concat!("https://mirrors.aliyun.com/pypi/packages/", $path), size: $size, sha: $sha },
            ],
        }
    };
}
#[cfg(all(windows, not(target_arch = "aarch64")))]
pub const RUNTIME: Pack = runtime!("a9/3e/27039badc39a1b01628b6b40b1ff1bf4a886e6dfb2f311c483606b7c86f7/onnxruntime-1.32.0-cp312-cp312-win_amd64.whl", 16_698_767, "efe7456952c243a05a53d5b8732953625144642c2f3989094277f6217f0c0c40", &[file("onnxruntime/capi/onnxruntime.dll", 22_668_640, "443c0065fcdba17618ddef05050308f4b471893c5c7da0337d6957c9073ad8a7")]);
#[cfg(all(windows, target_arch = "aarch64"))]
pub const RUNTIME: Pack = runtime!("5d/e1/2ee4e15cebe7c2868e1d9ef391450db0951e6bbb2f01b2eb926722e19397/onnxruntime-1.32.0-cp312-cp312-win_arm64.whl", 16_030_610, "64d394c69d561af3efd4d4f49dcac8f11d0ce135a20701c16d53b74056cd4cf8", &[file("onnxruntime/capi/onnxruntime.dll", 20_798_776, "a5c1951a7d495fa0c22a0865fe36981fe67f9d5dc7ba3893c20fa7266dd1e994")]);
/// Mac 上只有测试用。
#[cfg(not(windows))]
pub const RUNTIME: Pack = runtime!("6f/a4/480cd367bc135dd9951c89d461cc6af6be9302cd2ce91e231f6cb0e7ee1b/onnxruntime-1.32.0-cp312-cp312-macosx_14_0_arm64.whl", 22_519_308, "d52510bbbcc880c13b826f7d75cdf33ac5cf0bb864d960000fc29ce73f0cb83e", &[file("onnxruntime/capi/libonnxruntime.1.32.0.dylib", 35_272_344, "fa585fabbea65b823b9a8f7e27d46aee3989d1be7e36b528203d3a1fd613aae7")]);

/// X-ASR 中英双语，边听边出字，带标点，一次听 0.48 秒。Apache-2.0。转成 ONNX 的是 k2-fsa（sherpa-onnx）。
pub const SPEECH: Pack = Pack {
    id: "x-asr-zh-en-480ms",
    version: "2026-06-05",
    files: &[
        file("encoder.int8.onnx", 155_278_641, "908596dcc137a73b95be908ca55e88caa1b3dbbe8027c171615f4b0609c5eb1e"),
        file("decoder.onnx", 11_309_084, "a1cbc9eac2d5e3fb6617a218c67ad6daaa7f4e0fd225f08b2c22ab0413c8c257"),
        file("joiner.int8.onnx", 2_581_422, "aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3"),
        file("tokens.txt", 58_806, "b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c"),
    ],
    from: &[
        Source::Whole { url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2", size: 133_895_136, sha: SPEECH_SHA },
        Source::Whole { url: "https://www.modelscope.cn/models/zyaztec/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05/resolve/master/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2", size: 133_895_136, sha: SPEECH_SHA },
        Source::Each("https://huggingface.co/lorneluo/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05/resolve/4b86b17a5b96dcf6026a73e2239271faa9d6f5df/"),
        Source::Each("https://hf-mirror.com/lorneluo/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05/resolve/4b86b17a5b96dcf6026a73e2239271faa9d6f5df/"),
    ],
};
const SPEECH_SHA: &str = "fa5f63d618e5a01526e275a358bb7772e403f84808a4769fba52cffd8160bf74";

/// BiRefNet_lite，图缩到 512×512，MIT。用改写过可变形卷积的那份：结果一样，内存从 3.5 GB 降到 1 GB 出头。
pub const CUTOUT: Pack = Pack {
    id: "birefnet-lite-512",
    version: "2026-11-02",
    files: &[file("onnx/model_fp16.onnx", 100_426_205, "0fc1e8fb634e1f1bd77f24937e8007a5bce1c2a02dc3041638dc30c7e2ab18a0")],
    from: &[
        Source::Each("https://huggingface.co/h143N/birefnet-lite-512-chunked/resolve/d0b0c299a1d10b0a57b04d0f1f6088d5c0d6ebf2/"),
        Source::Each("https://hf-mirror.com/h143N/birefnet-lite-512-chunked/resolve/d0b0c299a1d10b0a57b04d0f1f6088d5c0d6ebf2/"),
    ],
};

/// 火狐自带翻译的模型，Mozilla 做的，MPL-2.0。权重另放一个文件，能直接映射，少占内存。
macro_rules! words {
    ($id:literal, $files:expr) => {
        Pack {
            id: concat!("firefox-", $id),
            version: "2026-12-24",
            files: $files,
            from: &[
                Source::Each("https://huggingface.co/marcosremar2/firefox-translations-ucast-onnx/resolve/d707691b639524258251741d551bce12d51701e6/"),
                Source::Each("https://hf-mirror.com/marcosremar2/firefox-translations-ucast-onnx/resolve/d707691b639524258251741d551bce12d51701e6/"),
            ],
        }
    };
}
pub const ZH_EN: Pack = words!("zh-en", &[
    file("zh-en/split/encoder_model.int8.onnx", 224_722, "ffe9f4fe4ffbe0fc2d498c8e75da60b36fb3cd56876e2db83a940a5dcbc133ea"),
    file("zh-en/split/encoder_model.int8.onnx.data", 37_896_192, "48165338b1503e4fc8f0077083342682af6a350b2277335c67b1f98626219c42"),
    file("zh-en/split/decoder_model_merged.int8.onnx", 161_446, "70f033bd33faede05af41b02e106fa65f15c68dc2c239ff85a7256432535eb78"),
    file("zh-en/split/decoder_model_merged.int8.onnx.data", 57_344_000, "a460ca455897a73ae3f2f09180eff3c769506b5e8ed85c3ee6cef5f7053e8845"),
    file("zh-en/source.tsv", 1_869_525, "b7e883f0b59de083de4ae4920371fd39bb217599e086d7a7526abe3a8eb24cc2"),
    file("zh-en/vocab.json", 1_238_174, "553539308456273292525ac28dbc4405608739e3047986b408667884ccef751a"),
    file("zh-en/target_vocab.json", 1_238_190, "b394e5c3f59aad13404da5682c6ea048e8d0f8502891d08f35b4f9a0f2d76639"),
]);
pub const EN_ZH: Pack = words!("en-zh", &[
    file("en-zh/split/encoder_model.int8.onnx", 233_717, "fd3988ef033e9a83645502b7716950d7b76fc0eca2e8f7be986bd50562eaaac1"),
    file("en-zh/split/encoder_model.int8.onnx.data", 24_117_248, "8b8c35c182286e0008b113489acaa1b4e5fa1f5821a868cf6091cc62690adb69"),
    file("en-zh/split/decoder_model_merged.int8.onnx", 187_034, "29479ab7bde317025366e22b219fb6557a6cc849c0757a7707d620839f189ae8"),
    file("en-zh/split/decoder_model_merged.int8.onnx.data", 34_177_024, "e4216fb8c42ef09518e9272737938351324f75c5f4de108e8d95cae8f45b95e7"),
    file("en-zh/source.tsv", 939_409, "8cd6b142d9be7d767ac618692d835dd7b59c09bea3461001a773ed117f23de03"),
    file("en-zh/vocab.json", 621_460, "4ac4dc481c69876a816048496953b6c01e6d38fcd6da22f42e68543f08344b6c"),
    file("en-zh/target_vocab.json", 586_520, "2e10b4b9a75e8955465cb8d9fe5d8d5ce2b49b99268a9dba85c60c321e385735"),
]);

#[cfg(test)]
pub const ALL: &[&Pack] = &[&RUNTIME, &SPEECH, &CUTOUT, &ZH_EN, &EN_ZH];

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn every_file_is_pinned() {
        let right = |sha: &str| sha.len() == 64 && sha.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        for pack in ALL {
            assert!(pack.from.len() > 1, "{} 只有一个地址", pack.id);
            assert!(pack.files.iter().all(|file| right(file.sha) && file.size > 0), "{}", pack.id);
            let names: HashSet<_> = pack.files.iter().map(File::name).collect();
            assert_eq!(names.len(), pack.files.len(), "{} 里有重名的", pack.id);
            for one in pack.from {
                match one {
                    // 写死在某一次提交上，对方后来改了也不影响
                    Source::Each(url) => assert!(url.starts_with("https://") && url.ends_with('/') && url.contains("/resolve/") && !url.contains("/main/"), "{url}"),
                    Source::Whole { url, size, sha } => assert!(url.starts_with("https://") && right(sha) && *size > 0, "{url}"),
                }
            }
        }
        assert_eq!(ALL.iter().map(|pack| pack.folder()).collect::<HashSet<_>>().len(), ALL.len());
    }
}
