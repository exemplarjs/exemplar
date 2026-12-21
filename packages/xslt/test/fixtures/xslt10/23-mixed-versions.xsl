<?xml version="1.0"?>
<!-- A 1.0 stylesheet with a template that says version 2.0: sequences there, first items in the rest. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="/catalog">
    <out>
      <one><xsl:value-of select="book/year"/></one>
      <two><xsl:call-template name="newer"/></two>
      <three xsl:version="2.0"><xsl:value-of select="book/@id" separator=","/></three>
      <four><xsl:value-of select="book/year + 0"/></four>
    </out>
  </xsl:template>
  <xsl:template name="newer" version="2.0">
    <xsl:value-of select="for $y in book/year return $y - 1900"/>
    <xsl:text>|</xsl:text>
    <xsl:value-of select="string-join(book/@genre, ' ')"/>
    <xsl:text>|</xsl:text>
    <xsl:value-of select="count(book[xs:integer(year) gt 1950])" xmlns:xs="http://www.w3.org/2001/XMLSchema"/>
  </xsl:template>
</xsl:stylesheet>
