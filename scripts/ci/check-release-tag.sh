#!/usr/bin/env bash
# Check the dispatch, the checked-out source and the tag before requesting signing.
set -euo pipefail

if [[ ${SIGNED_RELEASE:-false} != true ]]; then
  if [[ ${REQUEST_DRAFT:-false} == true ]]; then
    echo 'A GitHub Release draft requires signed_release.' >&2
    exit 1
  fi
  exit 0
fi

if [[ ! ${RELEASE_VERSION:-} =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ||
      ${RELEASE_TAG:-} != "v$RELEASE_VERSION" ||
      ${GITHUB_REF:-} != "refs/tags/$RELEASE_TAG" ]]; then
  echo 'Signing requires the matching v<release_version> tag and tag ref.' >&2
  exit 1
fi

tag_commit=$(git rev-parse --verify "refs/tags/$RELEASE_TAG^{commit}")
if [[ $tag_commit != "$(git rev-parse HEAD)" || $tag_commit != "${GITHUB_SHA:-}" ]]; then
  echo 'The release tag, triggering commit and checkout must match.' >&2
  exit 1
fi
