<?xml version="1.0"?>
<!-- Distinct values the XSLT 1.0 way, with preceding-sibling, and a variable built as a tree that tests true even when empty. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="/catalog">
    <xsl:variable name="empty-tree"><xsl:if test="false()">x</xsl:if></xsl:variable>
    <xsl:variable name="empty-string" select="''"/>
    <out>
      <xsl:for-each select="book[not(@genre = preceding-sibling::book/@genre)]">
        <xsl:sort select="@genre" order="descending"/>
        <genre position="{position()}"><xsl:value-of select="@genre"/></genre>
      </xsl:for-each>
      <xsl:for-each select="book/price/@currency[not(. = ../../preceding-sibling::book/price/@currency)]">
        <currency><xsl:value-of select="."/></currency>
      </xsl:for-each>
      <tree-is-true><xsl:value-of select="boolean($empty-tree)"/></tree-is-true>
      <tree-string><xsl:value-of select="concat('[', $empty-tree, ']')"/></tree-string>
      <string-is-true><xsl:value-of select="boolean($empty-string)"/></string-is-true>
    </out>
  </xsl:template>
</xsl:stylesheet>
