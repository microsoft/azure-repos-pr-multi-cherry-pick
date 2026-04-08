import * as SDK from "azure-devops-extension-sdk";
import { getClient } from "azure-devops-extension-api";

import {
  GitRestClient,
  GitPullRequest,
  GitCherryPick,
  GitAsyncRefOperationParameters,
  GitPullRequestMergeStrategy,
  GitAsyncOperationStatus,
  GitRepository,
  GitPullRequestSearchCriteria,
  PullRequestStatus
} from "azure-devops-extension-api/Git";

import { Constants, trimStart } from "../utilities";
import { IRestClientResult } from "../interfaces";

const client: GitRestClient = getClient(GitRestClient);

export async function CherryPickCommitsAsync(
  pullRequestContext: GitPullRequest,
  targetTopicBranchName: string,
  targetBranchName: string
): Promise<IRestClientResult<GitCherryPick>> {
  try {
    if (!targetTopicBranchName.startsWith("refs/heads")) {
      targetTopicBranchName = `refs/heads/${targetTopicBranchName}`;
    }

    if (!targetBranchName.startsWith("refs/heads")) {
      targetBranchName = `refs/heads/${targetBranchName}`;
    }

    const cherryPickSource: any = {
      pullRequestId: pullRequestContext.pullRequestId
    };

    const cherryPickRequestParams: GitAsyncRefOperationParameters = {
      generatedRefName: targetTopicBranchName,
      ontoRefName: targetBranchName,
      repository: pullRequestContext.repository,
      source: cherryPickSource
    };

    let cherryPick: GitCherryPick = await client.createCherryPick(
      cherryPickRequestParams,
      pullRequestContext.repository.project.id,
      pullRequestContext.repository.id
    );

    // Check for new status every second
    const intervalMs = 1000;
    const timeoutMs = Constants.RequestTimeoutSeconds * 1000;
    let retries = 0;
    let inProgress =
      cherryPick.status === GitAsyncOperationStatus.Queued ||
      cherryPick.status === GitAsyncOperationStatus.InProgress;

    while (inProgress && intervalMs * retries < timeoutMs) {
      await new Promise(resolve => setTimeout(resolve, intervalMs));

      cherryPick = await client.getCherryPick(
        pullRequestContext.repository.project.id,
        cherryPick.cherryPickId,
        pullRequestContext.repository.id
      );

      inProgress =
        cherryPick.status === GitAsyncOperationStatus.Queued ||
        cherryPick.status === GitAsyncOperationStatus.InProgress;

      retries++;
    }

    // If not complete, complain
    if (inProgress) {
      return { error: `Unable to cherry-pick to ${targetTopicBranchName}` };
    }

    if (cherryPick.status !== GitAsyncOperationStatus.Completed) {
      if (
        cherryPick.detailedStatus.conflict &&
        cherryPick.detailedStatus.currentCommitId
      ) {
        return {
          error: `There were conflicts when cherry-picking commit ${
            cherryPick.detailedStatus.currentCommitId
          }. This operation needs to be done locally.`
        };
      } else if (
        cherryPick.detailedStatus.failureMessage.toLowerCase() ===
        "invalidrefname"
      ) {
        return {
          error: `Invalid branch name: ${trimStart(
            targetTopicBranchName,
            "refs/heads/"
          )}`
        };
      }

      return { error: cherryPick.detailedStatus.failureMessage };
    }

    return { result: cherryPick };
  } catch (ex) {
    return { error: ex };
  }
}

export async function CreatePullRequestAsync(
  cherryPick: GitCherryPick,
  pullRequestContext: GitPullRequest,
  topicBranchName: string,
  targetBranchName: string,
  enableAutoComplete: boolean
): Promise<IRestClientResult<GitPullRequest>> {
  try {
    if (cherryPick.status !== GitAsyncOperationStatus.Completed) {
      throw new Error("Cherry-pick operation is not completed");
    }

    let sourceRefName = topicBranchName;
    if (!sourceRefName.startsWith("refs/heads")) {
      sourceRefName = `refs/heads/${sourceRefName}`;
    }

    let targetRefName = targetBranchName;
    if (!targetRefName.startsWith("refs/heads")) {
      targetRefName = `refs/heads/${targetRefName}`;
    }

    //Check that target topic branch doesnt have any open PR's
    const prSearchCriteria: GitPullRequestSearchCriteria = {
      targetRefName: targetRefName,
      creatorId: "",
      includeLinks: false,
      repositoryId: pullRequestContext.repository.id,
      reviewerId: "",
      sourceRefName: sourceRefName,
      sourceRepositoryId: "",
      status: PullRequestStatus.Active
    };

    const pullRequests = await client.getPullRequestsByProject(
      pullRequestContext.repository.project.id,
      prSearchCriteria
    );

    const pullRquestURL = `${
      pullRequestContext.repository.webUrl
    }/pullrequest/${pullRequestContext.pullRequestId}`;

    //If target topic branch has open PR
    if (pullRequests && pullRequests.length > 0) {
      const existingPullRequest = pullRequests[0];
      const updatedDescription: any = {
        description: `${existingPullRequest.description}
            ------------------------------
            This PR's commits were cherry-picked from [here](${pullRquestURL}).`
      };

      //Append new description if one exists
      if (existingPullRequest.description !== pullRequestContext.description) {
        //Update PR
        const updatedPullRequest = await client.updatePullRequest(
          updatedDescription,
          existingPullRequest.repository.id,
          existingPullRequest.pullRequestId
        );

        //Return updated PR
        return {
          result: updatedPullRequest
        };
      } else {
        //Return PR with no updates
        return {
          result: existingPullRequest
        };
      }
    }

    const updatedDescription = `${pullRequestContext.description}
          ------------------------------
          This PR's commits were cherry-picked from [here](${pullRquestURL}).`;

    //Create a new PR if none previously existed
    const completionOptions: any = {
      deleteSourceBranch: true,
      mergeStrategy: GitPullRequestMergeStrategy.Squash,
      squashMerge: true
    };

    const workItemRefs = await client.getPullRequestWorkItemRefs(
      pullRequestContext.repository.id,
      pullRequestContext.pullRequestId
    );

    const pullRequestToCreate: any = {
      sourceRefName: `refs/heads/${topicBranchName}`,
      targetRefName: `refs/heads/${targetBranchName}`,
      completionOptions: completionOptions,
      title: pullRequestContext.title || "",
      description: updatedDescription,
      workItemRefs: workItemRefs
    };

    // REST: autoCompleteSetBy no create —
    // https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/create
    if (enableAutoComplete) {
      const utilizadorAtual = SDK.getUser();
      if (utilizadorAtual && utilizadorAtual.id) {
        pullRequestToCreate.autoCompleteSetBy = { id: utilizadorAtual.id };
      }
    }

    const newPullRequest: GitPullRequest = await client.createPullRequest(
      pullRequestToCreate,
      pullRequestContext.repository.id,
      pullRequestContext.repository.project.id
    );

    return { result: newPullRequest };
  } catch (ex) {
    return { error: ex };
  }
}

export async function ValidateTargetBranchesAsync(
  repository: GitRepository,
  targetTopicBranchName: string,
  targetBranchName: string
): Promise<IRestClientResult<boolean>> {
  let targetBranch = targetBranchName;
  // Check to ensure targetBranch exists in repo
  if (!targetBranch.startsWith("heads/")) {
    targetBranch = `heads/${targetBranch}`;
  }
  const targetRef = await client.getRefs(
    repository.id,
    repository.project.id,
    targetBranch
  );

  if (!targetRef.find(x => x.name === `refs/${targetBranch}`)) {
    return {
      error: "Target branch does not exist",
      result: false
    };
  }

  let topicBranch = targetTopicBranchName;
  // Check to ensure targetTopicBranch does not exists in repo
  if (!topicBranch.startsWith("heads/")) {
    topicBranch = `heads/${topicBranch}`;
  }

  const targetTopicRefs = await client.getRefs(
    repository.id,
    repository.project.id,
    topicBranch
  );

  if (targetTopicRefs.find(x => x.name === `refs/${topicBranch}`)) {
    return {
      error: `Target topic branch already exists`,
      result: false
    };
  }

  return {
    result: true
  };
}
