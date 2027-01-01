import { bumpAccountEpoch } from "@/lib/my-senior/plan-owner";
import {
  finishMySeniorCloudPushDelete,
  quiesceMySeniorCloudPushForDelete,
} from "@/lib/my-senior/sync";

export async function runSeniorAccountDelete<T>(deleteAction: () => Promise<T>): Promise<T> {
  bumpAccountEpoch();
  try {
    await quiesceMySeniorCloudPushForDelete();
    return await deleteAction();
  } finally {
    finishMySeniorCloudPushDelete();
  }
}
