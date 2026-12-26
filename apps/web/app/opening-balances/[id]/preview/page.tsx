import { renderSnapshotPreview, type PreviewProps } from '../../../snapshot-preview/comparison';

export default function Preview(props: PreviewProps) {
  return renderSnapshotPreview('opening', props);
}
