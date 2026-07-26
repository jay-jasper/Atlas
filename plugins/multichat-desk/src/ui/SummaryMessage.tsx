import React, { useEffect, useMemo, useState } from "react";
import { Action, Detail, HStack, Text, VStack } from "@atlas/api";
import { truncateUtf8, utf8Length } from "../summaries/context.js";
import type { SummaryVersion } from "../summaries/models.js";

export function markdownPages(
  value: string,
  maxBytes = 48 * 1_024,
): string[] {
  if (!Number.isInteger(maxBytes) || maxBytes < 4) {
    throw new Error("summary-page-size");
  }
  if (!value) return [""];
  const pages: string[] = [];
  let remaining = value;
  while (remaining) {
    const page = utf8Length(remaining) <= maxBytes
      ? remaining
      : truncateUtf8(remaining, maxBytes);
    if (!page) throw new Error("summary-page-boundary");
    pages.push(page);
    remaining = remaining.slice(page.length);
  }
  return pages;
}

export interface SummaryMessageProps {
  readonly version: SummaryVersion;
  readonly reasoningVisible: boolean;
  readonly streaming: boolean;
  readonly hasPreviousVersion: boolean;
  readonly hasNextVersion: boolean;
  readonly onPreviousVersion: () => void;
  readonly onNextVersion: () => void;
}

export function SummaryMessage(props: SummaryMessageProps) {
  const contentPages = useMemo(
    () => markdownPages(props.version.content),
    [props.version.content],
  );
  const reasoningPages = useMemo(
    () => markdownPages(props.version.reasoning),
    [props.version.reasoning],
  );
  const [contentPage, setContentPage] = useState(
    props.streaming ? contentPages.length - 1 : 0,
  );
  const [reasoningPage, setReasoningPage] = useState(
    props.streaming ? reasoningPages.length - 1 : 0,
  );
  const [followContent, setFollowContent] = useState(props.streaming);
  const [followReasoning, setFollowReasoning] = useState(props.streaming);

  useEffect(() => {
    setContentPage(props.streaming ? contentPages.length - 1 : 0);
    setReasoningPage(props.streaming ? reasoningPages.length - 1 : 0);
    setFollowContent(props.streaming);
    setFollowReasoning(props.streaming);
  }, [props.version.id]);

  useEffect(() => {
    if (props.streaming && followContent) setContentPage(contentPages.length - 1);
  }, [contentPages.length, followContent, props.streaming]);

  useEffect(() => {
    if (props.streaming && followReasoning) setReasoningPage(reasoningPages.length - 1);
  }, [reasoningPages.length, followReasoning, props.streaming]);

  function previousContent(): void {
    setFollowContent(false);
    setContentPage((page) => Math.max(0, page - 1));
  }

  function nextContent(): void {
    setContentPage((page) => {
      const next = Math.min(contentPages.length - 1, page + 1);
      if (next === contentPages.length - 1) setFollowContent(true);
      return next;
    });
  }

  return (
    <VStack id="summary-message">
      <Text id="summary-version-status" value={props.version.status}>
        {props.version.status}
      </Text>
      <Detail
        id="summary-content"
        markdown={contentPages[Math.min(contentPage, contentPages.length - 1)]}
      />
      <HStack id="summary-content-pagination">
        <Text
          id="summary-page-status"
          value={`${contentPage + 1} / ${contentPages.length}`}
        >
          {`${contentPage + 1} / ${contentPages.length}`}
        </Text>
        {contentPage > 0 && (
          <Action
            id="summary-page-previous"
            title="Previous page"
            onAction={previousContent}
          />
        )}
        {contentPage + 1 < contentPages.length && (
          <Action
            id="summary-page-next"
            title="Next page"
            onAction={nextContent}
          />
        )}
      </HStack>
      {props.reasoningVisible && (
        <VStack id="summary-reasoning-region">
          <Detail
            id="summary-reasoning"
            markdown={reasoningPages[
              Math.min(reasoningPage, reasoningPages.length - 1)
            ]}
          />
          <Text
            id="reasoning-page-status"
            value={`${reasoningPage + 1} / ${reasoningPages.length}`}
          >
            {`${reasoningPage + 1} / ${reasoningPages.length}`}
          </Text>
          {reasoningPage > 0 && (
            <Action
              id="reasoning-page-previous"
              title="Previous reasoning page"
              onAction={() => {
                setFollowReasoning(false);
                setReasoningPage((page) => Math.max(0, page - 1));
              }}
            />
          )}
          {reasoningPage + 1 < reasoningPages.length && (
            <Action
              id="reasoning-page-next"
              title="Next reasoning page"
              onAction={() => setReasoningPage((page) => {
                const next = Math.min(reasoningPages.length - 1, page + 1);
                if (next === reasoningPages.length - 1) setFollowReasoning(true);
                return next;
              })}
            />
          )}
        </VStack>
      )}
      <HStack id="summary-version-actions">
        {props.hasPreviousVersion && (
          <Action
            id="summary-version-previous"
            title="Previous version"
            onAction={props.onPreviousVersion}
          />
        )}
        {props.hasNextVersion && (
          <Action
            id="summary-version-next"
            title="Next version"
            onAction={props.onNextVersion}
          />
        )}
      </HStack>
    </VStack>
  );
}
