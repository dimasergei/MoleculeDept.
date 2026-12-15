# Sound recognition

Google publishes [YAMNet](https://www.kaggle.com/models/google/yamnet/TfLite/classification-tflite)
under the [Apache License 2.0](LICENSE-APACHE-2.0.txt). The
[original model documentation](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)
describes the MobileNet architecture and AudioSet training corpus.

The offline build uses the [MediaPipe float32 TFLite model, version 1](https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite).
The model bytes are downloaded separately. `labels.json` is the embedded
`yamnet_label_list.txt` converted to a JSON array in its original order.
Studio checks the model and label digests separately and rejects scores with
unrecognized labels. Review the license for each dependency in `pins.json`
and the base image before distribution.

The worker decodes one recording into mono 16 kHz audio. Windows span
15,600 samples. They include both ends with at most 7,800 samples between
starts. Short recordings get zero padding. Scores are means over all
windows, so a brief sound may rank below a more persistent one. Overlapping
classes can score independently. Results are estimates, unsuitable for
identifying people or songs, proving absence of an event, or safety decisions.
